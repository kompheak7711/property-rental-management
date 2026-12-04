// AI staff design PR 4 (DL-368): each AI's Today tab. Its numbers of the day, its own sections
// (the AI Manager's waiting cards, reports and questions to staff; the Tenant helper's and the
// Front desk AI's hand-overs; the Accountant AI's Books check and Work log lines) and This month
// with the AI's main setting.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  AccountantAiApi,
  AccountantAiHistoryItem,
} from "../accountantai/accountantAiClient";
import type {
  AiOfficeDay,
  OfficeFaq,
  OfficeHandover,
  OfficeQuestion,
  OfficeSuggestion,
  ReportItem,
} from "../aioffice/aiOfficeClient";
import type { AiManagerApi } from "../aimanager/aiManagerClient";
import type { FrontDeskAiApi } from "../frontdeskai/frontDeskAiClient";
import { hashForPage } from "../shell/navigation";
import type { TenantHelperApi } from "../tenanthelper/tenantHelperClient";
import type { AiStaffId } from "./AiFace";
import { AiStaffPage, numberWord } from "./AiStaffPage";
import {
  AccountantAiPage,
  AiManagerPage,
  FrontDeskAiPage,
  TenantHelperPage,
} from "./staffPages";

beforeEach(() => {
  window.location.hash = "";
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function card(
  staff: AiStaffId,
  counts: Record<string, number>,
  percent = 38,
): AiOfficeDay["staff"][number] {
  return {
    staff,
    enabled: true,
    counts,
    books: null,
    history: true,
    month_cost: "$11.40",
    monthly_limit: "$30.00",
    month_used_percent: percent,
  };
}

function dayWith(change: Partial<AiOfficeDay>): AiOfficeDay {
  return {
    day: "2026-12-04",
    today: "2026-12-04",
    can_give: true,
    can_faq: true,
    staff: [],
    suggestions: [],
    tasks: [],
    questions: [],
    handovers: [],
    faq: [],
    ...change,
  };
}

function report(id: string, time: string, body: string): ReportItem {
  return {
    id,
    topic: "DAILY",
    kind: "MORNING",
    day: "2026-12-04",
    time,
    body_en: body,
    body_km: null,
  };
}

function officeOf(day: AiOfficeDay, items: ReportItem[] = []) {
  return {
    day: vi.fn().mockResolvedValue(day),
    reports: vi.fn().mockResolvedValue({
      day: day.day,
      today: day.today,
      search: null,
      counts: {},
      items,
    }),
    decide: vi.fn().mockResolvedValue("GIVEN"),
    faqDecide: vi.fn().mockResolvedValue("ADDED"),
  };
}

function managerApi() {
  return {
    read: vi.fn().mockResolvedValue({
      enabled: true,
      quiet_from: "22:00",
      quiet_until: "06:00",
    }),
    save: vi.fn(),
    saveManager: vi.fn(),
    saveReview: vi.fn(),
    history: vi.fn(),
  } as unknown as AiManagerApi & { read: ReturnType<typeof vi.fn> };
}

function suggestion(
  number: number,
  open: boolean,
  text: string,
): OfficeSuggestion {
  return {
    number,
    made_on: "2026-12-04",
    time: "14:52",
    area: "REPAIRS",
    text_en: text,
    text_km: text,
    unit: null,
    unit_id: null,
    problem_report: null,
    problem_report_id: null,
    employee_id: "e1",
    employee: "Dara",
    employee_km: "ដារ៉ា",
    due_on: null,
    decision: open ? null : "NOT_NOW",
    chat_role: null,
    decided_by: null,
    decided_time: null,
    decided_on: null,
    task: null,
    open,
  };
}

const FAQ: OfficeFaq = {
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
};

function question(
  time: string,
  employee: string,
  status: OfficeQuestion["status"],
  answered: string | null = null,
): OfficeQuestion {
  return {
    time,
    area: "CLEANING",
    employee,
    employee_km: employee,
    question_en: `A question for ${employee}`,
    question_km: `សំណួរ ${employee}`,
    status,
    answer: status === "ANSWERED" ? "YES" : null,
    note: null,
    answered_time: answered,
    unit: null,
    unit_id: null,
    problem_report: null,
    problem_report_id: null,
  };
}

function handover(
  source: string,
  who: string,
  status: OfficeHandover["status"],
  sentTo: string[],
  toManager = false,
): OfficeHandover {
  return {
    time: status === "WAITING" ? "14:21" : "09:40",
    source,
    who_en: who,
    who_km: who,
    summary: `${who} asks something`,
    sent_to: sentTo,
    to_manager: toManager,
    answered_by: status === "ANSWERED" ? "Sophea" : null,
    answered_by_km: status === "ANSWERED" ? "សុភា" : null,
    answered_time: status === "ANSWERED" ? "10:05" : null,
    status,
  };
}

function work(
  id: string,
  occurredAt: string,
  job: AccountantAiHistoryItem["job"],
  details: Record<string, unknown>,
  who: string | null = null,
): AccountantAiHistoryItem {
  return {
    id,
    job,
    occurred_at: occurredAt,
    who_name: who,
    status: "DONE",
    why: null,
    cost: "$0.03",
    details,
  };
}

describe("Each AI's Today tab", () => {
  it("TEST-FE-2720 Today shows the day's numbers with one word each, in the AI team card's order and zeros too, under the day's name", async () => {
    const office = officeOf(
      dayWith({
        staff: [
          card("AI_MANAGER", {
            reviews: 2,
            suggestions: 1,
            questions: 2,
            faq: 1,
          }),
        ],
      }),
    );
    render(
      <AiStaffPage
        active
        capabilities={null}
        chats={() => null}
        language="en"
        office={office}
        power={{
          turn: vi.fn(),
          onText: () => "",
          offText: () => "",
        }}
        propertyId="p1"
        settings={() => null}
        staff="AI_MANAGER"
      />,
    );
    const numbers = await screen.findByRole("region", {
      name: "Today, Friday 04/12/2026",
    });
    expect(
      within(numbers)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "2reviews",
      "1suggestion",
      "2questions to staff",
      "0warnings",
      "0answers",
      "1FAQ suggestion",
    ]);
    expect(numbers.querySelector(".ais-nums")?.getAttribute("data-count")).toBe(
      "6",
    );
    expect(numberWord("en", "FRONT_DESK_AI", "answers", 12)).toBe(
      "answered by the AI",
    );
    expect(numberWord("en", "FRONT_DESK_AI", "requests", 1)).toBe(
      "request card",
    );
    expect(numberWord("en", "ACCOUNTANT_AI", "bills_not_read", 0)).toBe(
      "bills not read",
    );
    expect(numberWord("km", "TENANT_HELPER", "handovers", 2)).toBe(
      "បានបញ្ជូនទៅបុគ្គលិក",
    );
  });

  it("TEST-FE-2721 the AI Manager's Today shows what waits for you with the AI team buttons; a decision saves through the same call, says what happened and reads the day again", async () => {
    window.location.hash = "#/aihistory";
    const office = officeOf(
      dayWith({
        staff: [card("AI_MANAGER", { suggestions: 2, faq: 1 })],
        suggestions: [
          suggestion(15, true, "U204: air-con repair is 5 days late"),
          suggestion(14, false, "Lobby checklist not done"),
        ],
        faq: [FAQ],
      }),
    );
    render(
      <AiManagerPage
        active
        api={managerApi()}
        capabilities={null}
        language="en"
        office={office}
        propertyId="p1"
      />,
    );
    const waiting = await screen.findByRole("region", {
      name: "Waiting for you",
    });
    expect(
      within(waiting)
        .getAllByRole("article")
        .map((item) => item.getAttribute("aria-label")),
    ).toEqual([
      "U204: air-con repair is 5 days late",
      "Add this answer to the FAQ?",
    ]);
    fireEvent.click(within(waiting).getByRole("button", { name: "Give task" }));
    expect(
      await within(waiting).findByText(
        "Task given. The employee has it in the Staff bot now.",
      ),
    ).toBeTruthy();
    expect(office.decide).toHaveBeenCalledWith("p1", 15, { decision: "GIVE" });
    await waitFor(() => {
      expect(office.day).toHaveBeenCalledTimes(2);
    });
    fireEvent.click(
      within(waiting).getByRole("button", { name: "Add to FAQ" }),
    );
    expect(
      await within(waiting).findByText(
        "Added to the FAQ. All AI staff use it from now on.",
      ),
    ).toBeTruthy();
    expect(office.faqDecide).toHaveBeenCalledWith("p1", 3, "ADD");
    office.decide.mockResolvedValueOnce("CLOSED");
    fireEvent.click(within(waiting).getByRole("button", { name: "Not now" }));
    expect(
      await within(waiting).findByText(
        "This card is closed: it was not decided in time.",
      ),
    ).toBeTruthy();
    expect(office.decide).toHaveBeenLastCalledWith("p1", 15, {
      decision: "NOT_NOW",
    });
    cleanup();

    render(
      <AiManagerPage
        active
        api={managerApi()}
        capabilities={null}
        language="en"
        office={officeOf(dayWith({ staff: [card("AI_MANAGER", {})] }))}
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("Nothing waits for you now.")).toBeTruthy();
  });

  it("TEST-FE-2722 the AI Manager's Today shows the reports sent today from the Reports list and the questions to staff with their answers", async () => {
    window.location.hash = "#/aihistory";
    const office = officeOf(
      dayWith({
        staff: [card("AI_MANAGER", { questions: 3 })],
        questions: [
          question("13:30", "Rithy", "WAITING"),
          question("09:00", "Vuthy", "NO_ANSWER"),
          question("07:45", "Chanthy", "ANSWERED", "08:02"),
        ],
      }),
      [
        report("r2", "18:00", "Day review\nPayments today: 2."),
        report("r1", "07:30", "Morning report\n2 check-ins, 1 check-out."),
      ],
    );
    render(
      <AiManagerPage
        active
        api={managerApi()}
        capabilities={null}
        language="en"
        office={office}
        propertyId="p1"
      />,
    );
    const reports = await screen.findByRole("region", {
      name: "Reports today",
    });
    expect(await within(reports).findByText("Morning report")).toBeTruthy();
    expect(within(reports).getByText("Day review")).toBeTruthy();
    expect(office.reports).toHaveBeenCalledWith("p1", {
      day: "2026-12-04",
      topic: null,
      search: null,
    });
    expect(
      within(reports)
        .getByRole("link", { name: "All reports" })
        .getAttribute("href"),
    ).toBe("#/aioffice?list=reports");
    const questions = screen.getByRole("region", {
      name: "Questions to staff",
    });
    const rows = within(questions).getAllByRole("listitem");
    expect(
      rows.map((row) => row.querySelector(".ui-chip")?.textContent),
    ).toEqual(["No answer yet", "No answer in 2 office hours", "Yes, 08:02"]);
    expect(within(rows[0] ?? questions).getByText("To Rithy")).toBeTruthy();
    cleanup();

    const failing = officeOf(dayWith({ staff: [card("AI_MANAGER", {})] }));
    failing.reports.mockRejectedValue(new Error("offline"));
    render(
      <AiManagerPage
        active
        api={managerApi()}
        capabilities={null}
        language="en"
        office={failing}
        propertyId="p1"
      />,
    );
    expect(
      await screen.findByText("The reports could not be read."),
    ).toBeTruthy();
    expect(screen.getByText("No questions to staff today.")).toBeTruthy();
  });

  it("TEST-FE-2723 the Tenant helper's and the Front desk AI's Today show only their own hand-overs of the day, each with who it went to and whether it was answered", async () => {
    window.location.hash = "#/helperhistory";
    const day = dayWith({
      staff: [
        card("TENANT_HELPER", { answers: 41, handovers: 2 }),
        card("FRONT_DESK_AI", { answers: 12, handovers: 1 }),
      ],
      handovers: [
        handover("Tenant helper", "U208 · Sok Dara", "WAITING", ["Sophea"]),
        handover("Tenant helper", "A110 · Keo Malis", "ANSWERED", ["Sophea"]),
        handover("Front desk AI", "A new customer", "WAITING", [], true),
      ],
    });
    const helper = {
      read: vi.fn().mockResolvedValue({ daily_answers_per_tenant: 20 }),
      save: vi.fn(),
      history: vi.fn(),
    } as unknown as TenantHelperApi;
    render(
      <TenantHelperPage
        active
        api={helper}
        capabilities={null}
        language="en"
        office={officeOf(day)}
        propertyId="p1"
      />,
    );
    const list = await screen.findByRole("region", {
      name: "Hand-overs today",
    });
    const cards = within(list).getAllByRole("article");
    expect(cards.map((item) => item.getAttribute("aria-label"))).toEqual([
      "U208 · Sok Dara",
      "A110 · Keo Malis",
    ]);
    expect(
      within(cards[0] ?? list).getByText("Passed to Sophea · no answer yet"),
    ).toBeTruthy();
    expect(
      within(cards[1] ?? list).getByText("Answered by Sophea at 10:05"),
    ).toBeTruthy();
    expect(
      within(cards[0] ?? list)
        .getByRole("link", { name: "Open chat" })
        .getAttribute("href"),
    ).toBe(hashForPage("tgcontact"));
    expect(
      within(list)
        .getByRole("link", { name: "See all chats" })
        .getAttribute("href"),
    ).toBe("#/helperhistory?tab=chats");
    cleanup();

    window.location.hash = "#/deskhistory";
    const desk = {
      read: vi.fn().mockResolvedValue({ daily_answers_per_person: 15 }),
      save: vi.fn(),
      history: vi.fn(),
    } as unknown as FrontDeskAiApi;
    render(
      <FrontDeskAiPage
        active
        api={desk}
        capabilities={null}
        language="en"
        office={officeOf(day)}
        propertyId="p1"
      />,
    );
    const deskList = await screen.findByRole("region", {
      name: "Hand-overs today",
    });
    expect(
      within(deskList)
        .getAllByRole("article")
        .map((item) => item.getAttribute("aria-label")),
    ).toEqual(["A new customer"]);
    expect(
      within(deskList).getByText("Passed to the Manager · no answer yet"),
    ).toBeTruthy();
    cleanup();

    render(
      <FrontDeskAiPage
        active
        api={desk}
        capabilities={null}
        language="en"
        office={officeOf(
          dayWith({ staff: [card("FRONT_DESK_AI", { answers: 3 })] }),
        )}
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("No hand-overs today.")).toBeTruthy();
  });

  it("TEST-FE-2724 the Accountant AI's Today shows last night's Books check and today's Work log lines (Phnom Penh time)", async () => {
    window.location.hash = "#/accountanthistory";
    const accountant = {
      ...card("ACCOUNTANT_AI", { bills_read: 1, bills_not_read: 0 }),
      books: { status: "DONE", fix: 2, check: 3 },
    };
    const api = {
      read: vi.fn().mockResolvedValue({ monthly_limit_usd_cents: 2000 }),
      save: vi.fn(),
      history: vi.fn().mockResolvedValue({
        next_before: null,
        items: [
          work(
            "w3",
            "2026-12-04T03:41:00+00:00",
            "READ_BILL",
            {
              supplier: "Sok Heng Hardware",
              fields: 5,
              currency: "USD",
              total_minor: 2500,
              record_number: "ER-0063",
            },
            "Dara",
          ),
          work("w2", "2026-12-03T19:00:00+00:00", "BOOKS_CHECK", {
            fix: 2,
            check: 3,
            info: 1,
            asked: 0,
          }),
          work("w1", "2026-12-03T09:12:00+00:00", "READ_BILL", { fields: 4 }),
        ],
      }),
    } as unknown as AccountantAiApi;
    render(
      <AccountantAiPage
        active
        api={api}
        capabilities={null}
        language="en"
        office={officeOf(dayWith({ staff: [accountant] }))}
        propertyId="p1"
      />,
    );
    const books = await screen.findByRole("region", {
      name: "Books check last night",
    });
    expect(
      within(books).getByText("Books check: 2 to fix, 3 to check"),
    ).toBeTruthy();
    expect(
      within(books)
        .getByRole("link", { name: "Open Books check" })
        .getAttribute("href"),
    ).toBe(hashForPage("bookscheck"));
    const log = screen.getByRole("region", { name: "Today's work" });
    await waitFor(() => {
      expect(within(log).getAllByRole("listitem")).toHaveLength(2);
    });
    const lines = within(log).getAllByRole("listitem");
    expect(
      lines.map((line) => line.querySelector(".ais-time")?.textContent),
    ).toEqual(["10:41", "02:00"]);
    expect(lines[0]?.textContent).toContain(
      "Read the bill Read 5 fields from a Sok Heng Hardware bill, $25.00",
    );
    expect(lines[0]?.textContent).toContain("Dara · Sent with ER-0063");
    expect(lines[1]?.textContent).toContain("App · ");
    expect(api.history).toHaveBeenCalledWith("p1", null);
    expect(
      within(log)
        .getByRole("link", { name: "See the whole Work log" })
        .getAttribute("href"),
    ).toBe("#/accountanthistory?tab=chats");
    cleanup();

    const failing = {
      ...api,
      history: vi.fn().mockRejectedValue(new Error("offline")),
    } as unknown as AccountantAiApi;
    render(
      <AccountantAiPage
        active
        api={failing}
        capabilities={null}
        language="en"
        office={officeOf(
          dayWith({ staff: [card("ACCOUNTANT_AI", { bills_read: 0 })] }),
        )}
        propertyId="p1"
      />,
    );
    expect(
      await screen.findByText("The work log could not be read."),
    ).toBeTruthy();
    expect(
      screen.queryByRole("region", { name: "Books check last night" }),
    ).toBeNull();
  });

  it("TEST-FE-2725 This month ends with the AI's main setting for the person who may change it; the Manager gets no setting line and no settings read", async () => {
    window.location.hash = "#/helperhistory";
    const read = vi.fn().mockResolvedValue({ daily_answers_per_tenant: 20 });
    const helper = {
      read,
      save: vi.fn(),
      history: vi.fn(),
    } as unknown as TenantHelperApi;
    const day = dayWith({
      staff: [card("TENANT_HELPER", { answers: 41 }, 80)],
    });
    render(
      <TenantHelperPage
        active
        api={helper}
        capabilities={null}
        language="en"
        office={officeOf(day)}
        propertyId="p1"
      />,
    );
    const month = await screen.findByRole("region", { name: "This month" });
    expect(
      await within(month).findByText("Up to 20 AI answers per tenant a day."),
    ).toBeTruthy();
    expect(
      within(month).getByText("The AI Manager bot warns you at 80%.").className,
    ).toContain("ais-warned");
    expect(read).toHaveBeenCalledWith("p1");
    cleanup();

    read.mockClear();
    render(
      <TenantHelperPage
        active
        api={helper}
        capabilities={new Set(["tenant_helper.history", "ai_office.view"])}
        language="en"
        office={officeOf(day)}
        propertyId="p1"
      />,
    );
    const managerMonth = await screen.findByRole("region", {
      name: "This month",
    });
    expect(
      within(managerMonth).getByText("$11.40 of $30.00 (80%)"),
    ).toBeTruthy();
    expect(
      within(managerMonth).queryByText("Up to 20 AI answers per tenant a day."),
    ).toBeNull();
    expect(read).not.toHaveBeenCalled();
    cleanup();

    window.location.hash = "#/aihistory";
    render(
      <AiManagerPage
        active
        api={managerApi()}
        capabilities={null}
        language="en"
        office={officeOf(dayWith({ staff: [card("AI_MANAGER", {})] }))}
        propertyId="p1"
      />,
    );
    expect(
      await screen.findByText(
        "Quiet hours 22:00 to 06:00: only urgent problems are sent.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("The AI Manager bot warns you at 80%.").className,
    ).toContain("ui-muted");
    cleanup();

    window.location.hash = "#/deskhistory";
    const desk = {
      read: vi.fn().mockRejectedValue(new Error("offline")),
      save: vi.fn(),
      history: vi.fn(),
    } as unknown as FrontDeskAiApi;
    render(
      <FrontDeskAiPage
        active
        api={desk}
        capabilities={null}
        language="en"
        office={officeOf(dayWith({ staff: [card("FRONT_DESK_AI", {})] }))}
        propertyId="p1"
      />,
    );
    const deskMonth = await screen.findByRole("region", { name: "This month" });
    await waitFor(() => {
      expect(desk.read).toHaveBeenCalled();
    });
    expect(within(deskMonth).queryByText(/AI answers per person/)).toBeNull();
    expect(
      within(deskMonth).getByRole("link", { name: "Change in Settings" }),
    ).toBeTruthy();
  });
});
