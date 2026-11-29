// AI Manager upgrade step 6 (DL-291): the AI office page, New task, and their rights.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MENU, pageAllowed } from "../shell/navigation";
import { AiOfficePage, staffWork } from "./AiOfficePage";
import {
  type AiOfficeApi,
  type AiOfficeDay,
  AiOfficeForbiddenError,
  AiOfficeInvalidError,
  type OfficeSuggestion,
  type OfficeTask,
  type TaskChoices,
  aiOfficeApi,
} from "./aiOfficeClient";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function suggestion(patch: Partial<OfficeSuggestion> = {}): OfficeSuggestion {
  return {
    number: 12,
    made_on: "2026-11-29",
    time: "07:30",
    area: "REPAIRS",
    text_en: "U204: air-con repair open 5 days",
    text_km: "U204៖ ការជួសជុលម៉ាស៊ីនត្រជាក់បើក 5 ថ្ងៃ",
    unit: "U204",
    unit_id: "unit-204",
    problem_report: "UP-0123",
    problem_report_id: "report-123",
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
    title_en: "U204 air-con repair",
    title_km: "ជួសជុលម៉ាស៊ីនត្រជាក់ U204",
    details: null,
    unit: "U204",
    unit_id: "unit-204",
    problem_report: null,
    problem_report_id: null,
    employee: "Dara",
    employee_km: "ដារ៉ា",
    due_on: "2026-11-30",
    status: "OPEN",
    note: null,
    ended_on: null,
    ended_time: null,
    given_by: "kompheak",
    given_role: "OWNER",
    given_on: "2026-11-29",
    given_time: "07:42",
    ai_suggested: true,
    ...patch,
  };
}

const DAY: AiOfficeDay = {
  day: "2026-11-29",
  today: "2026-11-29",
  can_give: true,
  can_faq: true,
  staff: [
    {
      staff: "AI_MANAGER",
      enabled: true,
      counts: {
        reviews: 2,
        suggestions: 5,
        questions: 1,
        warnings: 0,
        answers: 0,
      },
      books: null,
      history: true,
      month_cost: "$11.40",
      monthly_limit: "$30.00",
      month_used_percent: 38,
    },
    {
      staff: "TENANT_HELPER",
      enabled: true,
      counts: { questions: 41, answers: 41, handovers: 2 },
      books: null,
      history: false,
      month_cost: null,
      monthly_limit: null,
      month_used_percent: null,
    },
    {
      staff: "FRONT_DESK_AI",
      enabled: false,
      counts: { questions: 0, answers: 0, handovers: 0, requests: 0 },
      books: null,
      history: true,
      month_cost: "$3.10",
      monthly_limit: "$20.00",
      month_used_percent: 16,
    },
    {
      staff: "ACCOUNTANT_AI",
      enabled: true,
      counts: { bills_read: 3, bills_not_read: 0 },
      books: { status: "DONE", fix: 0, check: 0 },
      history: true,
      month_cost: "$2.60",
      monthly_limit: "$20.00",
      month_used_percent: 13,
    },
  ],
  suggestions: [
    suggestion({ number: 15, time: "15:08", open: true }),
    suggestion({
      number: 12,
      open: false,
      decision: "GIVEN",
      chat_role: "OWNER",
      decided_by: "kompheak",
      decided_time: "07:42",
      decided_on: "2026-11-29",
      task: {
        number: "T-0043",
        employee: "Chanthy",
        employee_km: "ចាន់ធី",
        due_on: "2026-11-29",
      },
    }),
    suggestion({
      number: 11,
      open: false,
      text_en: "Lobby checklist not done 2 days",
      unit: null,
      unit_id: null,
      problem_report: null,
      problem_report_id: null,
      decision: "NOT_NOW",
      chat_role: "OFFICE",
      decided_by: "Vanna",
      decided_time: "08:10",
      decided_on: "2026-11-29",
    }),
    suggestion({
      number: 9,
      made_on: "2026-11-27",
      time: "18:00",
      open: false,
      decision: "NOT_DECIDED",
    }),
  ],
  tasks: [
    task(),
    task({
      number: "T-0043",
      title_en: "U305 cleaning",
      employee: "Chanthy",
      status: "DONE",
      ended_on: "2026-11-29",
      ended_time: "11:40",
    }),
    task({
      number: "T-0045",
      title_en: "U110 water leak",
      status: "CANNOT_DO",
      note: "Need a new part",
      given_by: "Vanna",
      given_role: "MANAGER",
    }),
    task({
      number: "T-0039",
      title_en: "Oil the gate lock",
      details: "Use the oil in the store.",
      unit: null,
      unit_id: null,
      employee: "Vuthy",
      due_on: "2026-11-28",
      status: "LATE",
      given_by: "Vanna",
      given_role: "OFFICE",
      given_on: "2026-11-27",
      given_time: "10:00",
      ai_suggested: false,
    }),
  ],
  questions: [
    {
      time: "10:05",
      area: "CLEANING",
      employee: "Sreyneang",
      employee_km: "ស្រីនាង",
      question_en: "U305 cleaning has no answer. Was it cleaned?",
      question_km: "U305 មិនទាន់មានចម្លើយ។ តើបានសម្អាតហើយឬនៅ?",
      status: "ANSWERED",
      answer: "YES",
      note: null,
      answered_time: "10:12",
      unit: "U305",
      unit_id: "unit-305",
      problem_report: null,
      problem_report_id: null,
    },
    {
      time: "10:30",
      area: "REPAIRS",
      employee: "Vuthy",
      employee_km: "វុទ្ធី",
      question_en: "Was the gate lock oiled?",
      question_km: "តើបានដាក់ប្រេងសោទ្វារហើយឬនៅ?",
      status: "NO_ANSWER",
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
    {
      time: "14:20",
      source: "Tenant helper",
      who_en: "Sok Dara · Unit U208",
      who_km: "Sok Dara · បន្ទប់ U208",
      summary: "Asks to keep an e-bike in the room",
      sent_to: ["Sophea"],
      to_manager: true,
      answered_by: "Sophea",
      answered_by_km: "សុភា",
      answered_time: "14:24",
      status: "ANSWERED",
    },
  ],
  faq: [
    {
      number: 3,
      time: "18:00",
      for_bots: "BOTH",
      question_en: "Can I keep an e-bike in my room?",
      question_km: "តើខ្ញុំអាចទុកកង់អគ្គិសនីក្នុងបន្ទប់បានទេ?",
      answer_en: "No. Please park e-bikes in the parking.",
      answer_km: "ទេ។ សូមចតកង់អគ្គិសនីនៅចំណត។",
      decision: null,
      chat_role: null,
      decided_by: null,
      decided_time: null,
      faq_number: null,
      open: true,
    },
  ],
};

const CHOICES: TaskChoices = {
  day: "2026-11-30",
  today: "2026-11-29",
  people: [
    {
      employee_id: "emp-dara",
      name: "Dara",
      job: "Technician",
      job_km: "អ្នកបច្ចេកទេស",
    },
    {
      employee_id: "emp-chanthy",
      name: "Chanthy",
      job: "Cleaner",
      job_km: null,
    },
  ],
  units: [{ unit_id: "unit-110", number: "U110" }],
  problem_reports: [
    {
      problem_report_id: "report-119",
      number: "UP-0119",
      unit: "U110",
      type_en: "Water leak",
      type_km: "លេចទឹក",
      urgent: true,
    },
  ],
};

function fakeApi(overrides: Partial<AiOfficeApi> = {}): AiOfficeApi {
  return {
    day: vi.fn().mockResolvedValue(DAY),
    choices: vi.fn().mockResolvedValue(CHOICES),
    give: vi.fn().mockResolvedValue({ result: "GIVEN", number: "T-0050" }),
    decide: vi
      .fn()
      .mockImplementation(
        (_p: string, _n: number, choice: { decision: string }) =>
          Promise.resolve(choice.decision === "GIVE" ? "GIVEN" : "NOT_NOW"),
      ),
    faqDecide: vi
      .fn()
      .mockImplementation((_p: string, _n: number, decision: string) =>
        Promise.resolve(decision === "ADD" ? "ADDED" : "NO"),
      ),
    ...overrides,
  };
}

function page(api: AiOfficeApi, language: "en" | "km" = "en") {
  return render(
    <AiOfficePage active api={api} language={language} propertyId="p1" />,
  );
}

/** Shows one list of the day (the switch row above the list). */
async function openList(name: RegExp) {
  fireEvent.click(await screen.findByRole("button", { name }));
}

/** The New task form, open on the page. */
function newTaskForm() {
  return within(screen.getByRole("region", { name: "New task" }));
}

function row(attribute: string, value: string | number): HTMLElement {
  const found = document.querySelector<HTMLElement>(
    `tr[${attribute}="${String(value)}"]`,
  );
  if (found === null) throw new Error(`no row ${attribute}=${String(value)}`);
  return found;
}

describe("AI office page", () => {
  it("TEST-FE-2511 shows each AI staff's work of the day and its cost only when the reader may see it", async () => {
    page(fakeApi());
    const manager = await screen.findByRole("article", { name: "AI Manager" });
    expect(
      within(manager).getByText(
        "2 reviews · 5 suggestions · 1 question to staff",
      ),
    ).toBeTruthy();
    expect(
      within(manager).getByText("$11.40 of $30.00 this month"),
    ).toBeTruthy();
    expect(
      within(manager).getByRole("progressbar").getAttribute("aria-valuenow"),
    ).toBe("38");
    expect(
      within(manager)
        .getByRole("link", { name: "Open the history" })
        .getAttribute("href"),
    ).toBe("#/aihistory");
    const helper = screen.getByRole("article", { name: "Tenant helper" });
    expect(within(helper).getByText("41 answers · 2 hand-overs")).toBeTruthy();
    expect(within(helper).queryByRole("progressbar")).toBeNull();
    expect(within(helper).queryByText(/this month/)).toBeNull();
    expect(within(helper).queryByRole("link")).toBeNull();
    const desk = screen.getByRole("article", { name: "Front desk AI" });
    expect(within(desk).getByText("Off")).toBeTruthy();
    expect(within(desk).getByText("Nothing this day")).toBeTruthy();
    expect(
      within(screen.getByRole("article", { name: "Accountant AI" })).getByText(
        "3 bills read · Books check: no problem",
      ),
    ).toBeTruthy();
    expect(
      staffWork("en", {
        staff: "ACCOUNTANT_AI",
        enabled: true,
        counts: { bills_read: 3 },
        books: { status: "DONE", fix: 2, check: 1 },
        history: false,
        month_cost: null,
        monthly_limit: null,
        month_used_percent: null,
      }),
    ).toBe("3 bills read · Books check: 2 to fix, 1 to check");
    expect(screen.getByTestId("ao-day").textContent).toBe(
      "Sunday 29/11/2026 · Today",
    );
  });

  it("TEST-FE-2512 lists the suggestions with what happened, who decided, and links to their records", async () => {
    page(fakeApi());
    await screen.findByRole("heading", { name: "Suggestions" });
    const given = row("data-suggestion", 12);
    expect(within(given).getByText("Task given: T-0043")).toBeTruthy();
    expect(within(given).getByText("Chanthy, due 29/11/2026")).toBeTruthy();
    expect(within(given).getByText("kompheak, 07:42")).toBeTruthy();
    expect(
      within(given).getByRole("link", { name: "UP-0123" }).getAttribute("href"),
    ).toBe("#/problems/pr%3Areport-123");
    expect(
      within(given)
        .getByRole("link", { name: "Unit U204" })
        .getAttribute("href"),
    ).toBe("#/units/unit-204");
    expect(within(given).queryByRole("button")).toBeNull();
    const later = row("data-suggestion", 11);
    expect(within(later).getByText("Not now")).toBeTruthy();
    expect(within(later).getByText("Vanna, 08:10 (AI office)")).toBeTruthy();
    const old = row("data-suggestion", 9);
    expect(within(old).getByText("27/11/2026 18:00")).toBeTruthy();
    expect(within(old).getByText("Not decided")).toBeTruthy();
    const waiting = row("data-suggestion", 15);
    expect(within(waiting).getByText("Waiting")).toBeTruthy();
    expect(within(waiting).getByText("Dara, due 30/11/2026")).toBeTruthy();
  });

  it("TEST-FE-2513 gives the task or closes it as Not now, then reads the page again", async () => {
    const api = fakeApi();
    page(api);
    await screen.findByRole("heading", { name: "Suggestions" });
    fireEvent.click(
      within(row("data-suggestion", 15)).getByRole("button", {
        name: "Give task",
      }),
    );
    expect(
      await screen.findByText(
        "Task given. The employee has it in the Staff bot now.",
      ),
    ).toBeTruthy();
    expect(api.decide).toHaveBeenCalledWith("p1", 15, { decision: "GIVE" });
    await waitFor(() => {
      expect(api.day).toHaveBeenCalledTimes(2);
    });
    fireEvent.click(
      within(row("data-suggestion", 15)).getByRole("button", {
        name: "Not now",
      }),
    );
    expect(
      await screen.findByText(
        "Closed as Not now. The AI will not suggest it again for 3 days.",
      ),
    ).toBeTruthy();
    expect(api.decide).toHaveBeenLastCalledWith("p1", 15, {
      decision: "NOT_NOW",
    });
    // Someone else decided first: the page says so and shows the newest.
    vi.mocked(api.decide).mockResolvedValueOnce("ALREADY");
    fireEvent.click(
      within(row("data-suggestion", 15)).getByRole("button", {
        name: "Give task",
      }),
    );
    expect(
      await screen.findByText(
        "Someone decided this card first. The newest is shown.",
      ),
    ).toBeTruthy();
  });

  it("TEST-FE-2514 Change picks another employee and due day, then gives the task", async () => {
    const api = fakeApi();
    page(api);
    await screen.findByRole("heading", { name: "Suggestions" });
    fireEvent.click(
      within(row("data-suggestion", 15)).getByRole("button", {
        name: "Change",
      }),
    );
    const who = await screen.findByLabelText<HTMLSelectElement>("Who");
    await waitFor(() => {
      expect(who.value).toBe("emp-dara");
    });
    expect(api.choices).toHaveBeenCalledWith("p1", "2026-11-30");
    fireEvent.change(who, { target: { value: "emp-chanthy" } });
    fireEvent.change(screen.getByLabelText("Due day"), {
      target: { value: "2026-12-01" },
    });
    await waitFor(() => {
      expect(api.choices).toHaveBeenLastCalledWith("p1", "2026-12-01");
    });
    fireEvent.click(
      within(row("data-suggestion", 15)).getByRole("button", {
        name: "Give task",
      }),
    );
    await screen.findByText(
      "Task given. The employee has it in the Staff bot now.",
    );
    expect(api.decide).toHaveBeenCalledWith("p1", 15, {
      decision: "GIVE",
      employee_id: "emp-chanthy",
      due_on: "2026-12-01",
    });
  });

  it("TEST-FE-2515 shows each task's status, note, due day and who gave it", async () => {
    page(fakeApi());
    await openList(/^Tasks 4$/);
    expect(within(row("data-task", "T-0041")).getByText("Open")).toBeTruthy();
    expect(
      within(row("data-task", "T-0041")).getByText("AI suggested"),
    ).toBeTruthy();
    expect(
      within(row("data-task", "T-0043")).getByText("Done 11:40"),
    ).toBeTruthy();
    const cannot = row("data-task", "T-0045");
    expect(within(cannot).getByText("Cannot do")).toBeTruthy();
    expect(within(cannot).getByText("Note: Need a new part")).toBeTruthy();
    const late = row("data-task", "T-0039");
    expect(within(late).getByText("Late")).toBeTruthy();
    expect(within(late).getByText("Use the oil in the store.")).toBeTruthy();
    expect(within(late).getByText("Vanna, 27/11/2026 10:00")).toBeTruthy();
    expect(within(late).getByText("by hand")).toBeTruthy();
    expect(within(late).getByText("28/11/2026")).toBeTruthy();
  });

  it("TEST-FE-2516 New task offers the employees free on the due day and sends the task as written", async () => {
    const api = fakeApi();
    vi.spyOn(crypto, "randomUUID").mockReturnValue(
      "00000000-0000-4000-8000-000000000001",
    );
    page(api);
    await openList(/^Tasks/);
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    const employee = screen.getByLabelText<HTMLSelectElement>(/^Employee/);
    await waitFor(() => {
      expect(
        within(employee).getByRole("option", { name: "Dara (Technician)" }),
      ).toBeTruthy();
    });
    expect(api.choices).toHaveBeenCalledWith("p1", "2026-11-30");
    expect(screen.getByLabelText<HTMLInputElement>("Due day").value).toBe(
      "2026-11-30",
    );
    expect(
      screen.getByText("Sent as you write it. Staff read Khmer best."),
    ).toBeTruthy();
    fireEvent.click(newTaskForm().getByRole("button", { name: "Give task" }));
    expect(
      screen.getAllByRole("alert").map((node) => node.textContent),
    ).toEqual(["Pick an employee.", "Write a title."]);
    expect(api.give).not.toHaveBeenCalled();
    fireEvent.change(employee, { target: { value: "emp-dara" } });
    const about = screen.getByLabelText<HTMLSelectElement>(
      "About (if there is one)",
    );
    expect(
      within(about).getByRole("option", {
        name: "UP-0119 · Unit U110, Water leak (urgent)",
      }),
    ).toBeTruthy();
    fireEvent.change(about, { target: { value: "p:report-119" } });
    fireEvent.change(screen.getByLabelText(/^Title/), {
      target: { value: "  Check the water pump on the roof " },
    });
    fireEvent.change(screen.getByLabelText("Details"), {
      target: { value: "The water is weak on floor 5." },
    });
    fireEvent.click(newTaskForm().getByRole("button", { name: "Give task" }));
    expect(
      await screen.findByText(
        "Task T-0050 given. Dara has it in the Staff bot now.",
      ),
    ).toBeTruthy();
    expect(api.give).toHaveBeenCalledWith("p1", {
      request_id: "00000000-0000-4000-8000-000000000001",
      employee_id: "emp-dara",
      due_on: "2026-11-30",
      unit_id: null,
      problem_report_id: "report-119",
      title: "Check the water pump on the roof",
      details: "The water is weak on floor 5.",
    });
    expect(screen.queryByLabelText(/^Title/)).toBeNull();
  });

  it("TEST-FE-2517 marks an employee who is not free and keeps one request id for a retry", async () => {
    const give = vi
      .fn()
      .mockRejectedValueOnce(new AiOfficeInvalidError("AI_OFFICE_NOT_FREE"))
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValue({ result: "ALREADY", number: "T-0051" });
    const api = fakeApi({ give });
    page(api);
    await openList(/^Tasks/);
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    const employee = screen.getByLabelText<HTMLSelectElement>(/^Employee/);
    await waitFor(() => {
      expect(employee.options.length).toBe(3);
    });
    fireEvent.change(employee, { target: { value: "emp-chanthy" } });
    fireEvent.change(screen.getByLabelText(/^Title/), {
      target: { value: "Clean U110" },
    });
    fireEvent.click(newTaskForm().getByRole("button", { name: "Give task" }));
    expect(
      await screen.findByText(
        "This employee does not work on that day. Pick another employee or day.",
      ),
    ).toBeTruthy();
    expect(employee.getAttribute("aria-invalid")).toBe("true");
    fireEvent.click(newTaskForm().getByRole("button", { name: "Give task" }));
    expect(
      await screen.findByText("The task could not be given. Try again."),
    ).toBeTruthy();
    fireEvent.click(newTaskForm().getByRole("button", { name: "Give task" }));
    expect(await screen.findByText(/Task T-0051 given/)).toBeTruthy();
    const ids = give.mock.calls.map(
      (call) => (call[1] as { request_id: string }).request_id,
    );
    expect(new Set(ids).size).toBe(1);
    // A day outside today to 7 days ahead is refused before anything is sent.
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    fireEvent.change(screen.getByLabelText("Due day"), {
      target: { value: "2026-12-07" },
    });
    fireEvent.click(newTaskForm().getByRole("button", { name: "Give task" }));
    expect(screen.getAllByRole("alert")[0]?.textContent).toBe(
      "Pick a day from today to 7 days ahead.",
    );
  });

  it("TEST-FE-2518 shows the questions to staff with their answers and the hand-overs with who replied", async () => {
    page(fakeApi());
    await openList(/^Questions to staff/);
    expect(screen.getByText("Yes, 10:12")).toBeTruthy();
    expect(screen.getByText("No answer in 2 office hours")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Unit U305" }).getAttribute("href"),
    ).toBe("#/units/unit-305");
    await openList(/^Hand-overs 1$/);
    expect(screen.getByText("Tenant helper could not answer")).toBeTruthy();
    expect(screen.getByText("Sophea, the Manager")).toBeTruthy();
    expect(screen.getByText("Sophea replied, 14:24")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Asks to keep an e-bike in the room" })
        .getAttribute("href"),
    ).toBe("#/tgcontact");
  });

  it("TEST-FE-2519 adds an FAQ suggestion or says No, and shows no FAQ part without the right", async () => {
    const api = fakeApi();
    const { unmount } = page(api);
    await openList(/^FAQ suggestions 1$/);
    const line = row("data-faq", 3);
    expect(
      within(line).getByText("Tenant helper and Front desk AI"),
    ).toBeTruthy();
    fireEvent.click(within(line).getByRole("button", { name: "Add to FAQ" }));
    expect(
      await screen.findByText(
        "Added to the FAQ. All AI staff use it from now on.",
      ),
    ).toBeTruthy();
    expect(api.faqDecide).toHaveBeenCalledWith("p1", 3, "ADD");
    fireEvent.click(
      within(row("data-faq", 3)).getByRole("button", { name: "No" }),
    );
    expect(
      await screen.findByText("Closed as No. The AI staff do not use it."),
    ).toBeTruthy();
    unmount();

    // A Manager with only "AI office": no FAQ part, no buttons, no New task.
    page(
      fakeApi({
        day: vi.fn().mockResolvedValue({
          ...DAY,
          can_give: false,
          can_faq: false,
          faq: null,
          handovers: [],
        }),
      }),
    );
    await screen.findByRole("heading", { name: "Suggestions" });
    expect(
      screen.queryByRole("button", { name: /^FAQ suggestions/ }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /^Hand-overs/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Give task" })).toBeNull();
    await openList(/^Tasks/);
    expect(screen.getByText("T-0041")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New task" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Give task" })).toBeNull();
  });

  it("TEST-FE-2520 moves a day back and forth, and a past day has no buttons", async () => {
    const past: AiOfficeDay = { ...DAY, day: "2026-11-28" };
    const day = vi
      .fn()
      .mockImplementation((_p: string, wanted: string | null) =>
        Promise.resolve(
          wanted === null || wanted === "2026-11-29" ? DAY : past,
        ),
      );
    page(fakeApi({ day }));
    await screen.findByRole("heading", { name: "Suggestions" });
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Next day" })
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    await waitFor(() => {
      expect(screen.getByTestId("ao-day").textContent).toBe(
        "Saturday 28/11/2026",
      );
    });
    expect(day).toHaveBeenLastCalledWith("p1", "2026-11-28");
    expect(screen.getByText("Waiting")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Give task" })).toBeNull();
    await openList(/^Tasks/);
    expect(screen.queryByRole("button", { name: "New task" })).toBeNull();
    await openList(/^FAQ suggestions/);
    expect(screen.queryByRole("button", { name: "Add to FAQ" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await waitFor(() => {
      expect(screen.getByTestId("ao-day").textContent).toBe(
        "Sunday 29/11/2026 · Today",
      );
    });
    expect(day).toHaveBeenLastCalledWith("p1", null);
  });

  it("TEST-FE-2521 says who may open the page, offers Try again, and reads in Khmer", async () => {
    const day = vi
      .fn()
      .mockRejectedValueOnce(new AiOfficeForbiddenError())
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue(DAY);
    const { unmount } = page(fakeApi({ day }));
    expect(
      await screen.findByText(
        "The AI office is for the Owner and the Manager.",
      ),
    ).toBeTruthy();
    unmount();
    page(fakeApi({ day }), "km");
    fireEvent.click(
      await screen.findByRole("button", { name: "ព្យាយាមម្ដងទៀត" }),
    );
    expect(
      await screen.findByRole("heading", { name: "ការណែនាំ" }),
    ).toBeTruthy();
    expect(
      screen.getAllByText("U204៖ ការជួសជុលម៉ាស៊ីនត្រជាក់បើក 5 ថ្ងៃ").length,
    ).toBeGreaterThan(0);
    expect(screen.getByTestId("ao-day").textContent).toBe(
      "ថ្ងៃអាទិត្យ 29/11/2026 · ថ្ងៃនេះ",
    );
  });
});

describe("AI office client and rights", () => {
  it("TEST-FE-2522 reads and decides at the AI office addresses with the token, and keeps the refusal code", async () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue(
      "__Host-prm_csrf=token-1",
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: DAY }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: { result: "GIVEN", number: "T-0007" } }),
          {
            status: 200,
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: "AI_OFFICE_NOT_FREE", message: "x" },
          }),
          { status: 422 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { result: "NOT_NOW" } }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(new Response("{}", { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);

    const read = await aiOfficeApi.day("p 1", "2026-11-28");
    expect(read.staff).toHaveLength(4);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/properties/p%201/ai-office?day=2026-11-28",
    );
    const newTask = {
      request_id: "r-1",
      employee_id: "emp-dara",
      due_on: "2026-11-30",
      unit_id: null,
      problem_report_id: null,
      title: "Fix",
      details: null,
    };
    expect(await aiOfficeApi.give("p1", newTask)).toEqual({
      result: "GIVEN",
      number: "T-0007",
    });
    const [path, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(path).toBe("/properties/p1/ai-office/tasks");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ "X-CSRF-Token": "token-1" });
    expect(JSON.parse(init.body as string)).toEqual(newTask);
    await expect(aiOfficeApi.give("p1", newTask)).rejects.toMatchObject({
      code: "AI_OFFICE_NOT_FREE",
    });
    expect(await aiOfficeApi.decide("p1", 12, { decision: "NOT_NOW" })).toBe(
      "NOT_NOW",
    );
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      "/properties/p1/ai-office/suggestions/12/decision",
    );
    await expect(aiOfficeApi.faqDecide("p1", 3, "ADD")).rejects.toBeInstanceOf(
      AiOfficeForbiddenError,
    );
    expect(fetchMock.mock.calls[4]?.[0]).toBe(
      "/properties/p1/ai-office/faq/3/decision",
    );
  });

  it("TEST-FE-2523 is for the AI office right only and is the first item under AI staff", () => {
    expect(pageAllowed("aioffice", new Set(["ai_office.view"]))).toBe(true);
    // Staff (units, Problem reports, attendance) and the AI histories alone do not open it.
    expect(
      pageAllowed(
        "aioffice",
        new Set(["units.read", "problem_reports.read", "hr.attendance.read"]),
      ),
    ).toBe(false);
    expect(
      pageAllowed(
        "aioffice",
        new Set(["ai_manager.manage", "staff_tasks.give"]),
      ),
    ).toBe(false);
    const group = MENU.find((entry) => entry.label?.[0] === "AI staff");
    expect(group?.items[0]?.page).toBe("aioffice");
    expect(group?.items[0]?.icon).toBe("bot");
  });
});
