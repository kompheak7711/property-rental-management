// Accountant AI step 6 (DL-281): the Owner's settings tab and the Accountant AI history page.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { pageAllowed } from "../shell/navigation";
import { AccountantAiSettingsCard } from "./AccountantAiCard";
import {
  AccountantAiHistoryPage,
  didText,
  resultText,
} from "./AccountantAiHistoryPage";
import {
  type AccountantAiApi,
  type AccountantAiCard,
  AccountantAiChangedError,
  AccountantAiForbiddenError,
  type AccountantAiHistoryItem,
  AccountantAiRequestError,
  accountantAiApi,
} from "./accountantAiClient";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const CARD: AccountantAiCard = {
  enabled: false,
  monthly_limit_usd_cents: 2000,
  version: 0,
  month_cost: "$4.80",
  month_used_percent: 24,
};

function item(
  id: string,
  job: AccountantAiHistoryItem["job"],
  status: string,
  details: Record<string, unknown>,
  extra: Partial<AccountantAiHistoryItem> = {},
): AccountantAiHistoryItem {
  return {
    id,
    job,
    occurred_at: "2026-11-25T03:41:00+00:00",
    who_name: null,
    status,
    why: null,
    cost: "$0.00",
    details,
    ...extra,
  };
}

const READ = item(
  "r1",
  "READ_BILL",
  "DONE",
  {
    form: "URGENT_REPORT",
    supplier: "Sok Heng Hardware",
    currency: "USD",
    total_minor: 250,
    fields: 8,
    record_number: "ER-0063",
  },
  { who_name: "Dara", cost: "$0.03" },
);
const NIGHT = item(
  "b1",
  "BOOKS_CHECK",
  "DONE",
  { run_on: "2026-11-25", fix: 2, check: 3, info: 1, asked: 1, reasons: 1 },
  { occurred_at: "2026-11-24T19:00:00+00:00", cost: "$0.02" },
);
const NOTE = item(
  "n1",
  "MONTH_NOTE",
  "SHOWN",
  { month: "2026-10-01", try_no: 1, numbers_checked: 14, words: 186 },
  { occurred_at: "2026-11-03T09:12:00+00:00", cost: "$0.05" },
);

function fakeApi(overrides: Partial<AccountantAiApi> = {}): AccountantAiApi {
  return {
    read: vi.fn().mockResolvedValue(CARD),
    save: vi
      .fn()
      .mockImplementation((_property: string, version: number, change) =>
        Promise.resolve({ ...CARD, ...change, version: version + 1 }),
      ),
    history: vi
      .fn()
      .mockResolvedValue({ items: [READ, NIGHT, NOTE], next_before: null }),
    ...overrides,
  };
}

function showCard(api: AccountantAiApi, language: "en" | "km" = "en") {
  render(
    <AccountantAiSettingsCard
      active
      api={api}
      language={language}
      propertyId="p1"
    />,
  );
}

function showHistory(api: AccountantAiApi, language: "en" | "km" = "en") {
  render(
    <AccountantAiHistoryPage
      active
      api={api}
      language={language}
      propertyId="p1"
    />,
  );
}

describe("Accountant AI settings tab", () => {
  it("TEST-FE-2475 (DL-281, mock-up phase 4) shows the saved limit and the month's cost; marks a wrong amount, then saves with the version", async () => {
    // Changed on purpose (DL-370): one Money limit section; the reason box and Save show after a
    // change; on and off is the page's switch, so the save sends it as read.
    const api = fakeApi();
    showCard(api);
    const money = await screen.findByRole("region", { name: "Money limit" });
    expect(
      within(money).getByLabelText<HTMLInputElement>("Monthly AI cost limit")
        .value,
    ).toBe("20.00");
    expect(within(money).getByText("a month")).toBeTruthy();
    expect(
      within(money).getByText(
        "Used this month: $4.80 (24%). The AI Manager bot warns you at 80% and 100%.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Accountant AI on")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

    fireEvent.change(screen.getByLabelText("Monthly AI cost limit"), {
      target: { value: "twenty" },
    });
    expect(within(money).getByText("Was $20.00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getAllByRole("alert").map((n) => n.textContent)).toEqual([
      "Type an amount from 0.00 to 1000.00, like 20.00.",
      "Write the reason.",
    ]);
    fireEvent.change(screen.getByLabelText("Monthly AI cost limit"), {
      target: { value: "1000.01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getAllByRole("alert")[0]?.textContent).toContain(
      "Type an amount",
    );
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Monthly AI cost limit"), {
      target: { value: "25.50" },
    });
    fireEvent.change(screen.getByLabelText(/Reason for the change/), {
      target: { value: "More bills to read this month" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved. It works at once.")).toBeTruthy();
    expect(api.save).toHaveBeenCalledWith("p1", 0, {
      enabled: false,
      monthly_limit_usd_cents: 2550,
      reason: "More bills to read this month",
    });
  });

  it("TEST-FE-2481 (DL-281) reads the newest settings when someone saved first, says when the person has no right, and shows Khmer words", async () => {
    const api = fakeApi({
      save: vi.fn().mockRejectedValue(new AccountantAiChangedError()),
    });
    showCard(api);
    fireEvent.change(await screen.findByLabelText("Monthly AI cost limit"), {
      target: { value: "22.00" },
    });
    fireEvent.change(screen.getByLabelText(/Reason for the change/), {
      target: { value: "Change" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Someone saved these settings first",
    );
    expect(api.read).toHaveBeenCalledTimes(2);
    expect(
      screen.getByLabelText<HTMLInputElement>(/Reason for the change/).value,
    ).toBe("Change");
    cleanup();

    showCard(
      fakeApi({
        read: vi.fn().mockRejectedValue(new AccountantAiForbiddenError()),
      }),
    );
    expect(
      await screen.findByText("You do not have the right to see this."),
    ).toBeTruthy();
    cleanup();

    showCard(fakeApi(), "km");
    expect(
      await screen.findByRole("region", { name: "កម្រិតប្រាក់" }),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("កម្រិតថ្លៃ AI ប្រចាំខែ"), {
      target: { value: "22.00" },
    });
    expect(screen.getByRole("button", { name: "រក្សាទុក" })).toBeTruthy();
  });
});

describe("Accountant AI history", () => {
  it("TEST-FE-2482 (DL-281, DL-369) shows each reading, night check and note as a card under its day, with the job, the time, for whom, the cost, what the AI did and the result", async () => {
    const api = fakeApi();
    showHistory(api);
    expect(
      await screen.findByText(
        "Every reading, check and note, newest first. Owner only. Read only. Kept 12 months.",
      ),
    ).toBeTruthy();
    // UI standard UX-01 and UX-08 (DL-388): the Chats tab draws no header of its own; the page
    // header belongs to the AI staff page around it, so a screen has one title.
    expect(document.querySelector("header, h1")).toBeNull();
    // DL-369: no table; a heading for each day, then one card for each job.
    expect(screen.queryByRole("table")).toBeNull();
    expect(
      [...document.querySelectorAll(".ais-day-head")].map(
        (head) => head.textContent,
      ),
    ).toEqual(["Wednesday 25/11/2026", "Tuesday 03/11/2026"]);
    expect(
      screen
        .getAllByRole("article")
        .map((card) =>
          [...card.querySelectorAll(".ui-chip, span, p")]
            .filter((part) => part.children.length === 0)
            .map((part) => part.textContent),
        ),
    ).toEqual([
      [
        "Read the bill",
        "10:41 · for Dara",
        "$0.03",
        "Read 8 fields from a Sok Heng Hardware bill, $2.50",
        "Sent with ER-0063",
      ],
      [
        "Books check",
        "02:00 · App",
        "$0.02",
        "Night check: 2 to fix, 3 to check, 1 for your information",
        "The AI wrote 1 of 1 reasons for unusual amounts",
      ],
      [
        "Month note",
        "16:12 · App",
        "$0.05",
        "Note for October 2026, try 1, 186 words",
        "Shown; all 14 numbers match",
      ],
    ]);
    const night = within(
      screen.getByRole("article", { name: "Books check, 02:00" }),
    );
    expect(
      night
        .getByRole("link", { name: "Open Books check" })
        .getAttribute("href"),
    ).toBe("#/bookscheck");
    expect(api.history).toHaveBeenCalledWith("p1", null, null);
  });

  it("TEST-FE-2673 (DL-365, DL-369) shows what the AI did and the result whole in the job's card, with the cost at its top", async () => {
    showHistory(fakeApi());
    const did = await screen.findByText(
      "Night check: 2 to fix, 3 to check, 1 for your information",
    );
    const result = screen.getByText(
      "The AI wrote 1 of 1 reasons for unusual amounts",
    );
    const card = did.closest("article");
    expect(card?.classList.contains("ais-job")).toBe(true);
    expect(result.closest("article")).toBe(card);
    expect(result.classList.contains("ok")).toBe(true);
    expect(
      screen.getByText("$0.02").closest(".ais-job-top")?.parentElement,
    ).toBe(card);
  });

  it("TEST-FE-2483 (DL-281) says in plain words what became of each try: not read, off, the limit, failed, stopped and waiting", () => {
    const words = (found: AccountantAiHistoryItem) => [
      didText("en", found),
      resultText("en", found),
    ];
    expect(
      words(
        item("a", "READ_BILL", "UNREADABLE", { fields: 0 }, { why: "BLURRED" }),
      ),
    ).toEqual(["Could not read the photo (blurred)", "–"]);
    expect(
      words(
        item("b", "READ_BILL", "DONE", {
          supplier: null,
          currency: "KHR",
          total_minor: 48000,
          fields: 5,
          record_number: null,
        }),
      ),
    ).toEqual([
      "Read 5 fields from a bill, 48,000 riel",
      "Not on a record yet",
    ]);
    expect(words(item("c", "READ_BILL", "LIMIT", {}))[0]).toBe(
      "Not read: the month's AI limit was reached",
    );
    expect(words(item("d", "READ_BILL", "OFF", {}))[0]).toBe(
      "Not read: the Accountant AI was off",
    );
    expect(words(item("e", "READ_BILL", "FAILED", {}))[0]).toBe(
      "The AI could not read it this time",
    );
    expect(words(item("f", "READ_BILL", "WAITING", {}))[0]).toBe("Reading now");
    const night = { fix: 0, check: 1, info: 0, asked: 0, reasons: 0 };
    expect(words(item("g", "BOOKS_CHECK", "DONE", night))[1]).toBe(
      "No unusual amount to ask about",
    );
    expect(
      words(item("h", "BOOKS_CHECK", "NO_AI", night, { why: "OFF" }))[1],
    ).toBe("Simple checks only: the Accountant AI was off");
    expect(
      words(item("i", "BOOKS_CHECK", "NO_AI", night, { why: "LIMIT" }))[1],
    ).toBe("Simple checks only: the month's AI limit was reached");
    expect(words(item("j", "BOOKS_CHECK", "FAILED", night))[1]).toBe(
      "The AI reasons were not written this time",
    );
    expect(words(item("k", "BOOKS_CHECK", "ASKING", night))[1]).toBe(
      "Asking the AI now",
    );
    const note = { month: "2026-10-01", try_no: 2, words: null };
    expect(
      words(
        item(
          "l",
          "MONTH_NOTE",
          "STOPPED",
          { ...note, wrong_number: "$1,510" },
          { why: "NUMBER" },
        ),
      ),
    ).toEqual([
      "Note for October 2026, try 2",
      "Stopped: it wrote $1,510, which did not match",
    ]);
    expect(
      words(item("m", "MONTH_NOTE", "STOPPED", note, { why: "TOO_LONG" }))[1],
    ).toBe("Stopped: longer than 200 words");
    expect(
      words(item("n", "MONTH_NOTE", "NO_AI", note, { why: "OFF" }))[1],
    ).toBe("Not written: the Accountant AI was off");
    expect(
      words(item("o", "MONTH_NOTE", "NO_AI", note, { why: "LIMIT" }))[1],
    ).toBe("Not written: the month's AI limit was reached");
    expect(words(item("p", "MONTH_NOTE", "FAILED", note))[1]).toBe(
      "The AI could not write it this time",
    );
    expect(words(item("q", "MONTH_NOTE", "WAITING", note))[1]).toBe(
      "Writing now",
    );
  });

  it("TEST-FE-2484 (DL-281, DL-369) filters by job, pages older cards and says when a job has nothing", async () => {
    const history = vi
      .fn()
      .mockResolvedValueOnce({ items: [READ], next_before: READ.occurred_at })
      .mockResolvedValueOnce({ items: [NIGHT], next_before: null })
      .mockResolvedValueOnce({ items: [], next_before: null });
    showHistory(fakeApi({ history }));
    fireEvent.click(await screen.findByRole("button", { name: "Show older" }));
    expect(
      await screen.findByRole("article", { name: "Books check, 02:00" }),
    ).toBeTruthy();
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(history).toHaveBeenLastCalledWith("p1", null, READ.occurred_at);
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Job"), {
      target: { value: "MONTH_NOTE" },
    });
    expect(
      await screen.findByText("Nothing for this job in the last 12 months."),
    ).toBeTruthy();
    expect(history).toHaveBeenLastCalledWith("p1", "MONTH_NOTE", null);
  });

  it("TEST-FE-2485 (DL-281) shows nothing yet, the refusal without the right, a failure with Try again, and Khmer words", async () => {
    showHistory(
      fakeApi({
        history: vi.fn().mockResolvedValue({ items: [], next_before: null }),
      }),
    );
    expect(
      await screen.findByText("No Accountant AI work in the last 12 months."),
    ).toBeTruthy();
    cleanup();

    showHistory(
      fakeApi({
        history: vi.fn().mockRejectedValue(new AccountantAiForbiddenError()),
      }),
    );
    expect(
      await screen.findByText("You do not have the right to see this."),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Job")).toBeNull();
    cleanup();

    const history = vi
      .fn()
      .mockRejectedValueOnce(new AccountantAiRequestError())
      .mockResolvedValue({ items: [NOTE], next_before: null });
    showHistory(fakeApi({ history }), "km");
    fireEvent.click(
      await screen.findByRole("button", { name: "ព្យាយាមម្ដងទៀត" }),
    );
    expect(
      await screen.findByText("កំណត់ចំណាំប្រចាំខែ", { selector: ".ui-chip" }),
    ).toBeTruthy();
    expect(screen.getByText("16:12 · កម្មវិធី")).toBeTruthy();
  });
});

describe("Accountant AI client and rights", () => {
  it("TEST-FE-2486 (DL-281) the history page and the Settings tab are for the Owner's Accountant AI right only", () => {
    expect(pageAllowed("accountanthistory", new Set(["audit.view"]))).toBe(
      false,
    );
    expect(
      pageAllowed("accountanthistory", new Set(["accountant_ai.books_check"])),
    ).toBe(false);
    expect(
      pageAllowed("accountanthistory", new Set(["accountant_ai.manage"])),
    ).toBe(true);
    expect(pageAllowed("settings", new Set(["accountant_ai.manage"]))).toBe(
      true,
    );
    expect(
      pageAllowed("settings", new Set(["accountant_ai.books_check"])),
    ).toBe(false);
  });

  it("TEST-FE-2487 (DL-281) saves with the version and the CSRF token, reads the history by job, and maps 403 and 412", async () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue(
      "__Host-prm_csrf=token-1",
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { ...CARD, version: 1 } }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: { items: [READ], next_before: null } }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: { items: [{ ...READ, job: "PAYROLL" }], next_before: null },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response("{}", { status: 403 }))
      .mockResolvedValueOnce(new Response("{}", { status: 412 }));
    vi.stubGlobal("fetch", fetchMock);
    const saved = await accountantAiApi.save("p 1", 0, {
      enabled: true,
      monthly_limit_usd_cents: 2000,
      reason: "Test",
    });
    expect(saved.version).toBe(1);
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/properties/p%201/accountant-ai");
    expect(init.method).toBe("PUT");
    expect(init.headers).toMatchObject({
      "If-Match": '"0"',
      "X-CSRF-Token": "token-1",
    });
    const page = await accountantAiApi.history("p1", "READ_BILL", null);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/properties/p1/accountant-ai/history?limit=50&job=READ_BILL",
    );
    expect(page.items[0]?.details.record_number).toBe("ER-0063");
    // A job the app does not know is refused.
    await expect(accountantAiApi.history("p1", null)).rejects.toBeInstanceOf(
      AccountantAiRequestError,
    );
    await expect(accountantAiApi.read("p1")).rejects.toBeInstanceOf(
      AccountantAiForbiddenError,
    );
    await expect(
      accountantAiApi.save("p1", 0, {
        enabled: false,
        monthly_limit_usd_cents: 2000,
        reason: "x",
      }),
    ).rejects.toBeInstanceOf(AccountantAiChangedError);
  });
});
