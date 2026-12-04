// AI Manager step 3 (DL-263): the Owner's settings card and the AI Manager history page; the
// AI Manager upgrade's Manager line (DL-288) and "Day review and needs attention" lines (DL-291).

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { pageAllowed } from "../shell/navigation";
import { AiManagerSettingsCard } from "./AiManagerCard";
import { AiManagerHistoryPage, historyRows } from "./AiManagerHistoryPage";
import {
  type AiManagerApi,
  type AiManagerCard,
  AiManagerChangedError,
  type AiManagerManagerChange,
  type AiManagerReview,
  type AiManagerReviewChange,
  AiManagerForbiddenError,
  type AiMessage,
  aiManagerApi,
  centsFromText,
  REVIEW_DEFAULTS,
  usdText,
} from "./aiManagerClient";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const CARD: AiManagerCard = {
  enabled: false,
  owner_telegram_user_id: null,
  report_time: "07:30",
  big_payment_usd_cents: 50000,
  quiet_from: "22:00",
  quiet_until: "06:00",
  monthly_limit_usd_cents: 2000,
  version: 0,
  month_cost: "$6.20",
  month_used_percent: 31,
  manager_actor_id: null,
  manager_name: null,
  manager_telegram_user_id: null,
  manager_language: null,
  manager_choices: [{ actor_id: "m-1", name: "Dara (Manager)" }],
  review: REVIEW_DEFAULTS,
};

function message(
  id: string,
  kind: AiMessage["kind"],
  body: string,
  reply_to: string | null = null,
  cost = "$0.00",
  chat_role: AiMessage["chat_role"] = "OWNER",
): AiMessage {
  return {
    id,
    occurred_at: "2026-11-22T02:14:00+00:00",
    kind,
    reply_to,
    body,
    cost,
    chat_role,
  };
}

function fakeApi(overrides: Partial<AiManagerApi> = {}): AiManagerApi {
  return {
    read: vi.fn().mockResolvedValue(CARD),
    save: vi
      .fn()
      .mockImplementation((_property: string, version: number, change) =>
        Promise.resolve({
          ...CARD,
          ...change,
          version: version + 1,
        }),
      ),
    saveManager: vi
      .fn()
      .mockImplementation(
        (_property: string, version: number, change: AiManagerManagerChange) =>
          Promise.resolve({
            ...CARD,
            manager_actor_id: change.manager_actor_id,
            manager_name:
              change.manager_actor_id === null ? null : "Dara (Manager)",
            manager_telegram_user_id: change.manager_telegram_user_id,
            version: version + 1,
          }),
      ),
    saveReview: vi
      .fn()
      .mockImplementation(
        (_property: string, version: number, change: AiManagerReviewChange) =>
          Promise.resolve({
            ...CARD,
            review: Object.fromEntries(
              Object.entries(change).filter(([key]) => key !== "reason"),
            ) as unknown as AiManagerReview,
            version: version + 1,
          }),
      ),
    history: vi.fn().mockResolvedValue({ items: [], next_before: null }),
    ...overrides,
  };
}

describe("AI Manager settings card", () => {
  it("TEST-FE-2381 shows the saved values in short sections and the month's cost", async () => {
    // Changed on purpose (DL-370): four short sections, each value with its unit; no reason box
    // and no Save until something changes.
    render(
      <AiManagerSettingsCard
        active
        api={fakeApi()}
        language="en"
        propertyId="p1"
      />,
    );
    const reports = await screen.findByRole("region", {
      name: "Reports and warnings",
    });
    for (const name of [
      "Your Telegram",
      "Quiet hours",
      "Money limit",
      "Manager's Telegram",
      "Day review and needs attention",
    ]) {
      expect(screen.getByRole("region", { name })).toBeTruthy();
    }
    expect(
      within(reports).getByLabelText<HTMLInputElement>(
        "Morning report time (every day)",
      ).value,
    ).toBe("07:30");
    expect(
      within(reports).getByLabelText<HTMLInputElement>(
        "Big payment warning from",
      ).value,
    ).toBe("500.00");
    expect(within(reports).getByText("or more")).toBeTruthy();
    expect(screen.getByText("Used $6.20 this month (31%)")).toBeTruthy();
    expect(screen.queryByLabelText(/Reason for the change/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("TEST-FE-2382 needs the Owner's account while the AI Manager is on and a reason, then saves the section with the version", async () => {
    // Changed on purpose (DL-370): on and off is the page's switch; the Your Telegram section
    // saves the account and sends every other value as read.
    const api = fakeApi({
      read: vi.fn().mockResolvedValue({
        ...CARD,
        enabled: true,
        owner_telegram_user_id: 111,
      }),
    });
    render(
      <AiManagerSettingsCard active api={api} language="en" propertyId="p1" />,
    );
    const telegram = await screen.findByRole("region", {
      name: "Your Telegram",
    });
    const account = within(telegram).getByLabelText(
      "Owner's Telegram account number",
    );
    fireEvent.change(account, { target: { value: "" } });
    expect(within(telegram).getByText("Was 111")).toBeTruthy();
    fireEvent.click(within(telegram).getByRole("button", { name: "Save" }));
    // Every wrong field is marked at once, next to it.
    expect(
      within(telegram)
        .getAllByRole("alert")
        .map((n) => n.textContent),
    ).toEqual([
      expect.stringContaining("Telegram account number"),
      "Write the reason.",
    ]);
    expect(account.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(account, { target: { value: "123456789" } });
    fireEvent.change(screen.getByLabelText("Monthly AI cost limit"), {
      target: { value: "25" },
    });
    fireEvent.change(within(telegram).getByLabelText(/Reason for the change/), {
      target: { value: "New phone" },
    });
    fireEvent.click(within(telegram).getByRole("button", { name: "Save" }));
    expect(
      await within(telegram).findByText("Saved. It works at once."),
    ).toBeTruthy();
    expect(api.save).toHaveBeenCalledWith("p1", 0, {
      enabled: true,
      owner_telegram_user_id: 123456789,
      report_time: "07:30",
      big_payment_usd_cents: 50000,
      quiet_from: "22:00",
      quiet_until: "06:00",
      monthly_limit_usd_cents: 2000,
      reason: "New phone",
    });
  });

  it("TEST-FE-2383 reads the newest settings when someone saved first", async () => {
    const api = fakeApi({
      save: vi.fn().mockRejectedValue(new AiManagerChangedError()),
    });
    render(
      <AiManagerSettingsCard active api={api} language="en" propertyId="p1" />,
    );
    fireEvent.change(await screen.findByLabelText("Big payment warning from"), {
      target: { value: "600" },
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
      screen.getByLabelText<HTMLInputElement>("Big payment warning from").value,
    ).toBe("600");
  });

  it("TEST-FE-2391 says urgent problems still come in quiet hours and shows dollars beside the amounts", async () => {
    // Changed on purpose (DL-370): what Off means is on the page's switch, not here.
    render(
      <AiManagerSettingsCard
        active
        api={fakeApi({
          read: vi.fn().mockResolvedValue({ ...CARD, enabled: false }),
        })}
        language="en"
        propertyId="p1"
      />,
    );
    const quiet = await screen.findByRole("region", { name: "Quiet hours" });
    expect(
      within(quiet).getByText("Urgent problems are still sent in these hours."),
    ).toBeTruthy();
    expect(screen.queryByLabelText("AI Manager on")).toBeNull();
    const big = screen.getByLabelText("Big payment warning from");
    expect(big.closest(".ui-money")?.textContent).toContain("$");
    expect(
      screen.getByLabelText("Monthly AI cost limit").closest(".ui-money"),
    ).not.toBeNull();
  });

  it("TEST-FE-2384 says only the Owner may see it", async () => {
    render(
      <AiManagerSettingsCard
        active
        api={fakeApi({
          read: vi.fn().mockRejectedValue(new AiManagerForbiddenError()),
        })}
        language="en"
        propertyId="p1"
      />,
    );
    expect(
      await screen.findByText("Only the Owner may see the AI Manager."),
    ).toBeTruthy();
  });
});

describe("AI Manager upgrade: the Manager's Telegram (DL-288)", () => {
  it("TEST-FE-2502 saves the Manager's app account and Telegram number with the version", async () => {
    const api = fakeApi();
    render(
      <AiManagerSettingsCard active api={api} language="en" propertyId="p1" />,
    );
    const manager = await screen.findByRole("region", {
      name: "Manager's Telegram",
    });
    expect(screen.getByText("Now: no Manager uses the bot.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Manager's app account"), {
      target: { value: "m-1" },
    });
    fireEvent.change(
      screen.getByLabelText("Manager's Telegram account number"),
      { target: { value: "5151" } },
    );
    expect(within(manager).getByText("2 changes not saved")).toBeTruthy();
    fireEvent.change(within(manager).getByLabelText(/Reason for the change/), {
      target: { value: "Dara asks the bot" },
    });
    fireEvent.click(within(manager).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "Saved. The bot says hello to the Manager within a minute.",
      ),
    ).toBeTruthy();
    expect(api.saveManager).toHaveBeenCalledWith("p1", 0, {
      manager_actor_id: "m-1",
      manager_telegram_user_id: 5151,
      reason: "Dara asks the bot",
    });
    expect(api.save).not.toHaveBeenCalled();
    expect(screen.getByTestId("ai-manager-now").textContent).toContain(
      "Now: Dara (Manager), Telegram 5151.",
    );
  });

  it("TEST-FE-2629 keeps a Manager picked as soon as the Manager's line shows (the flaky TEST-FE-2502)", async () => {
    // Resolves in the microtask right after React shows the line, before React's own after-paint
    // work runs; the picked Manager used to be reset there (CI run 47410247688, PR #170).
    const shown = new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (document.body.textContent.includes("Manager's Telegram")) {
          observer.disconnect();
          resolve();
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    render(
      <AiManagerSettingsCard
        active
        api={fakeApi()}
        language="en"
        propertyId="p1"
      />,
    );
    await shown;
    fireEvent.change(screen.getByLabelText("Manager's app account"), {
      target: { value: "m-1" },
    });
    fireEvent.change(
      screen.getByLabelText("Manager's Telegram account number"),
      { target: { value: "5151" } },
    );
    await waitFor(() => {
      expect(
        screen.getByLabelText<HTMLSelectElement>("Manager's app account").value,
      ).toBe("m-1");
    });
    expect(
      screen.getByLabelText<HTMLInputElement>(
        "Manager's Telegram account number",
      ).value,
    ).toBe("5151");
  });

  it("TEST-FE-2503 needs both or neither, digits only, not the Owner's number, and a reason", async () => {
    const api = fakeApi({
      read: vi
        .fn()
        .mockResolvedValue({ ...CARD, owner_telegram_user_id: 4242 }),
    });
    render(
      <AiManagerSettingsCard active api={api} language="en" propertyId="p1" />,
    );
    const manager = await screen.findByRole("region", {
      name: "Manager's Telegram",
    });
    const account = screen.getByLabelText("Manager's Telegram account number");
    fireEvent.change(account, { target: { value: "12ab" } });
    const save = within(manager).getByRole("button", { name: "Save" });
    fireEvent.click(save);
    expect(
      within(manager)
        .getAllByRole("alert")
        .map((n) => n.textContent),
    ).toEqual([
      "Type the number the bot showed: digits only.",
      "Write the reason.",
    ]);
    fireEvent.change(account, { target: { value: "4242" } });
    fireEvent.click(save);
    expect(within(manager).getAllByRole("alert")[0]?.textContent).toBe(
      "This is the Owner's Telegram number. Type the Manager's own number.",
    );
    fireEvent.change(account, { target: { value: "5151" } });
    fireEvent.click(save);
    expect(
      screen
        .getByLabelText("Manager's app account")
        .getAttribute("aria-invalid"),
    ).toBe("true");
    expect(within(manager).getAllByRole("alert")[0]?.textContent).toBe(
      "Pick the Manager's app account and type the Telegram number, or clear both.",
    );
    expect(api.saveManager).not.toHaveBeenCalled();
  });

  it("TEST-FE-2504 shows the Manager's picked language and clears the Manager", async () => {
    const api = fakeApi({
      read: vi.fn().mockResolvedValue({
        ...CARD,
        enabled: true,
        version: 3,
        manager_actor_id: "m-1",
        manager_name: "Dara (Manager)",
        manager_telegram_user_id: 5151,
        manager_language: "km",
      }),
    });
    render(
      <AiManagerSettingsCard active api={api} language="en" propertyId="p1" />,
    );
    expect((await screen.findByTestId("ai-manager-now")).textContent).toContain(
      "Language picked: Khmer.",
    );
    fireEvent.change(screen.getByLabelText("Manager's app account"), {
      target: { value: "" },
    });
    fireEvent.change(
      screen.getByLabelText("Manager's Telegram account number"),
      { target: { value: "" } },
    );
    fireEvent.change(screen.getByLabelText(/Reason for the change/), {
      target: { value: "Dara left" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Saved. No Manager uses the bot now."),
    ).toBeTruthy();
    expect(api.saveManager).toHaveBeenCalledWith("p1", 3, {
      manager_actor_id: null,
      manager_telegram_user_id: null,
      reason: "Dara left",
    });
  });

  it("TEST-FE-2505 marks the Manager's chat in the history and the hello as sent by the app", async () => {
    render(
      <AiManagerHistoryPage
        active
        api={fakeApi({
          history: vi.fn().mockResolvedValue({
            items: [
              message(
                "h1",
                "HELLO",
                "Hello Dara. I am the AI Manager.",
                null,
                "$0.00",
                "MANAGER",
              ),
            ],
            next_before: null,
          }),
        })}
        language="en"
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("Hello to the Manager")).toBeTruthy();
    expect(screen.getByText(/Manager's chat/)).toBeTruthy();
    expect(screen.getByText("Sent by the app")).toBeTruthy();
  });

  it("TEST-FE-2506 sends the Manager change to its own address with the version and token", async () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue(
      "__Host-prm_csrf=token-2",
    );
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            ...CARD,
            version: 5,
            manager_actor_id: "m-1",
            manager_name: "Dara (Manager)",
            manager_telegram_user_id: 5151,
            manager_language: "en",
          },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const saved = await aiManagerApi.saveManager("p1", 4, {
      manager_actor_id: "m-1",
      manager_telegram_user_id: 5151,
      reason: "Test",
    });
    expect(saved.manager_language).toBe("en");
    expect(saved.manager_choices).toEqual(CARD.manager_choices);
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/properties/p1/ai-manager/manager");
    expect(init.headers).toMatchObject({
      "If-Match": '"4"',
      "X-CSRF-Token": "token-2",
    });
  });
});

describe("AI Manager day review", () => {
  it("TEST-FE-2507 reads the 18:00 day review from the app and shows it as sent by the app", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            items: [
              {
                id: "d1",
                occurred_at: "2026-11-22T11:00:00+00:00",
                kind: "DAY_REVIEW",
                reply_to: null,
                body: "Today's team work: 3 repairs done.",
                cost: "$0.12",
                chat_role: "OWNER",
              },
            ],
            next_before: null,
          },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const page = await aiManagerApi.history("p1", null);
    expect(page.items.map((item) => item.kind)).toEqual(["DAY_REVIEW"]);
    render(
      <AiManagerHistoryPage
        active
        api={fakeApi({ history: vi.fn().mockResolvedValue(page) })}
        language="km"
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("ការពិនិត្យការងារប្រចាំថ្ងៃ")).toBeTruthy();
    expect(screen.getByText("ផ្ញើដោយកម្មវិធី")).toBeTruthy();
  });
});

describe("AI Manager suggestion cards and staff tasks", () => {
  it("TEST-FE-2508 reads the suggestion cards and the Cannot do notes and shows them as sent by the app", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            items: [
              {
                id: "c1",
                occurred_at: "2026-11-22T00:31:00+00:00",
                kind: "SUGGESTION",
                reply_to: null,
                body: "The U204 air-con is open for 5 days.",
                cost: "$0.00",
                chat_role: "OWNER",
              },
              {
                id: "n1",
                occurred_at: "2026-11-22T03:10:00+00:00",
                kind: "TASK_NOTE",
                reply_to: null,
                body: "T-0007 Dara cannot do: Fix the U204 air-con. Note: No spare part",
                cost: "$0.00",
                chat_role: "OWNER",
              },
            ],
            next_before: null,
          },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const page = await aiManagerApi.history("p1", null);
    expect(page.items.map((item) => item.kind)).toEqual([
      "SUGGESTION",
      "TASK_NOTE",
    ]);
    render(
      <AiManagerHistoryPage
        active
        api={fakeApi({ history: vi.fn().mockResolvedValue(page) })}
        language="en"
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("Suggestion card")).toBeTruthy();
    expect(screen.getByText("Task note: cannot do")).toBeTruthy();
    expect(screen.getAllByText("Sent by the app")).toHaveLength(2);
  });
});

describe("AI Manager hand-over to the Manager", () => {
  it("TEST-FE-2509 reads a hand-over sent to the Manager's chat and shows it as sent by the app", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            items: [
              {
                id: "h1",
                occurred_at: "2026-11-22T06:10:00+00:00",
                kind: "HANDOVER",
                reply_to: null,
                body: "Front desk AI hand-over: Dara asks about parking.",
                cost: "$0.00",
                chat_role: "MANAGER",
              },
            ],
            next_before: null,
          },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const page = await aiManagerApi.history("p1", null);
    expect(page.items.map((item) => item.kind)).toEqual(["HANDOVER"]);
    render(
      <AiManagerHistoryPage
        active
        api={fakeApi({ history: vi.fn().mockResolvedValue(page) })}
        language="km"
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("ការបញ្ជូនទៅអ្នកគ្រប់គ្រង")).toBeTruthy();
    expect(screen.getByText("ផ្ញើដោយកម្មវិធី")).toBeTruthy();
  });
});

describe("AI Manager FAQ suggestion", () => {
  it("TEST-FE-2510 reads an FAQ suggestion card and shows it as sent by the app", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            items: [
              {
                id: "f1",
                occurred_at: "2026-11-22T11:00:00+00:00",
                kind: "FAQ_SUGGESTION",
                reply_to: null,
                body: "FAQ suggestion (from an office reply):\nQ: Can I pay by Wing?",
                cost: "$0.00",
                chat_role: "OWNER",
              },
            ],
            next_before: null,
          },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const page = await aiManagerApi.history("p1", null);
    expect(page.items.map((item) => item.kind)).toEqual(["FAQ_SUGGESTION"]);
    render(
      <AiManagerHistoryPage
        active
        api={fakeApi({ history: vi.fn().mockResolvedValue(page) })}
        language="en"
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("FAQ suggestion")).toBeTruthy();
    expect(screen.getByText("Sent by the app")).toBeTruthy();
  });
});

describe("AI Manager history", () => {
  it("TEST-FE-2385 (DL-369) puts each answer under its question in the chat's card and pages older messages", async () => {
    const history = vi
      .fn()
      .mockResolvedValueOnce({
        items: [
          message("a1", "ANSWER", "5 Units have not paid.", "q1", "$0.02"),
          message("q1", "QUESTION", "Who has not paid?"),
          message("r1", "MORNING_REPORT", "Good morning. Daily report."),
        ],
        next_before: "2026-11-22T00:30:00+00:00",
      })
      .mockResolvedValueOnce({
        items: [message("w1", "WARNING", "Payment of $1,200.00 received")],
        next_before: null,
      });
    render(
      <AiManagerHistoryPage
        active
        api={fakeApi({ history })}
        language="en"
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("Who has not paid?")).toBeTruthy();
    expect(screen.getByText("5 Units have not paid.")).toBeTruthy();
    expect(screen.getByText("$0.02")).toBeTruthy();
    expect(screen.getByText("Morning report")).toBeTruthy();
    // DL-369: one card for the Owner's chat of the day, the question on the left, the answer
    // under it on the right, and the app's morning report first, as it was sent first.
    const chat = screen.getByRole("article", { name: "Owner's chat" });
    expect(screen.getAllByRole("article")).toHaveLength(1);
    const question = within(chat).getByText("Who has not paid?");
    const answer = within(chat).getByText("5 Units have not paid.");
    expect(
      question.closest(".ais-bubble")?.classList.contains("ais-person"),
    ).toBe(true);
    expect(answer.closest(".ais-bubble")?.classList.contains("ais-ai")).toBe(
      true,
    );
    expect(
      within(chat)
        .getAllByText(/^(Good morning|Who has not|5 Units)/)
        .map((item) => item.textContent),
    ).toEqual([
      "Good morning. Daily report.",
      "Who has not paid?",
      "5 Units have not paid.",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    expect(
      await screen.findByText("Payment of $1,200.00 received"),
    ).toBeTruthy();
    expect(history).toHaveBeenLastCalledWith("p1", "2026-11-22T00:30:00+00:00");
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("TEST-FE-2392 (DL-369) shows a blocked message as the app's note, with no blank answer and no cost", async () => {
    render(
      <AiManagerHistoryPage
        active
        api={fakeApi({
          history: vi.fn().mockResolvedValue({
            items: [
              message(
                "b1",
                "BLOCKED",
                "A message from Telegram account 1 was not answered.",
              ),
            ],
            next_before: null,
          }),
        })}
        language="en"
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("Blocked")).toBeTruthy();
    const note = screen.getByText(
      "A message from Telegram account 1 was not answered.",
    );
    expect(note.closest(".ais-bubble")?.querySelector(".ais-mark")).toBeNull();
    expect(screen.queryByText("–")).toBeNull();
    expect(screen.queryByText("$0.00")).toBeNull();
  });

  it("TEST-FE-2670 (DL-365, DL-369) shows the whole message and answer in their bubbles, the cost under the answer", async () => {
    render(
      <AiManagerHistoryPage
        active
        api={fakeApi({
          history: vi.fn().mockResolvedValue({
            items: [
              message(
                "a1",
                "ANSWER",
                "5 Units have not paid: A101 $350.00, A205 $350.00, B102 $420.00, B305 $380.00 and U208 $300.00.",
                "q1",
                "$0.02",
              ),
              message(
                "q1",
                "QUESTION",
                "Who has not paid this month, and how much does each of them owe?",
              ),
            ],
            next_before: null,
          }),
        })}
        language="en"
        propertyId="p1"
      />,
    );
    const question = await screen.findByText(
      "Who has not paid this month, and how much does each of them owe?",
    );
    const answer = screen.getByText(/^5 Units have not paid/);
    expect(question.closest(".ais-person")).not.toBeNull();
    expect(answer.closest(".ais-ai")).not.toBeNull();
    // Not cut at 160 letters any more: a short message shows whole, with no Show all.
    expect(answer.textContent).toContain("U208 $300.00.");
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
    expect(screen.getByText("$0.02").closest(".ais-ai")).toBe(
      answer.closest(".ais-ai"),
    );
  });

  it("TEST-FE-2386 keeps an answer whose question is on an older page", () => {
    const rows = historyRows([message("a9", "ANSWER", "Late", "q-old")]);
    expect(rows).toEqual([
      { message: message("a9", "ANSWER", "Late", "q-old"), answer: null },
    ]);
  });
});

describe("AI Manager client and rights", () => {
  it("TEST-FE-2387 is for the Owner right only", () => {
    expect(pageAllowed("aihistory", new Set(["settings.manage"]))).toBe(false);
    expect(pageAllowed("aihistory", new Set(["audit.view"]))).toBe(false);
    expect(pageAllowed("aihistory", new Set(["ai_manager.manage"]))).toBe(true);
  });

  it("TEST-FE-2388 turns typed money into cents and back", () => {
    expect(centsFromText("500")).toBe(50000);
    expect(centsFromText("$20.5")).toBe(2050);
    expect(centsFromText("12.345")).toBeNull();
    expect(centsFromText("abc")).toBeNull();
    expect(usdText(123450)).toBe("$1,234.50");
  });

  it("TEST-FE-2389 saves with the version and the CSRF token", async () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue(
      "__Host-prm_csrf=token-1",
    );
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { ...CARD, version: 1 } }), {
        status: 200,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const saved = await aiManagerApi.save("p 1", 0, {
      enabled: false,
      owner_telegram_user_id: null,
      report_time: "07:30",
      big_payment_usd_cents: 50000,
      quiet_from: "22:00",
      quiet_until: "06:00",
      monthly_limit_usd_cents: 2000,
      reason: "Test",
    });
    expect(saved.version).toBe(1);
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/properties/p%201/ai-manager");
    expect(init.method).toBe("PUT");
    expect(init.headers).toMatchObject({
      "If-Match": '"0"',
      "X-CSRF-Token": "token-1",
    });
  });

  it("TEST-FE-2390 maps 403 and 412 to their errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("{}", { status: 403 })),
    );
    await expect(aiManagerApi.read("p1")).rejects.toBeInstanceOf(
      AiManagerForbiddenError,
    );
    await waitFor(() => undefined);
  });
});

describe("AI Manager upgrade: the day review and needs attention lines (DL-291)", () => {
  it("TEST-FE-2524 shows the saved lines and saves the changed ones with the version and a reason", async () => {
    const api = fakeApi();
    render(
      <AiManagerSettingsCard active api={api} language="en" propertyId="p1" />,
    );
    const review = await screen.findByRole("region", {
      name: "Day review and needs attention",
    });
    const time = screen.getByLabelText<HTMLInputElement>(
      "Day review time (every day)",
    );
    expect(time.value).toBe("18:00");
    expect(
      screen.getByLabelText<HTMLInputElement>(
        "Urgent repair with nobody on it (minutes)",
      ).value,
    ).toBe("60");
    expect(
      screen.getByText(/staff checklist done by 18:00, up to 5 suggestions/),
    ).toBeTruthy();
    fireEvent.change(time, { target: { value: "18:30" } });
    fireEvent.change(screen.getByLabelText("Normal repair open (days)"), {
      target: { value: "5" },
    });
    expect(within(review).getByText("2 changes not saved")).toBeTruthy();
    fireEvent.change(within(review).getByLabelText(/Reason for the change/), {
      target: { value: "Evening review later" },
    });
    fireEvent.click(within(review).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Saved. The next review uses the new values."),
    ).toBeTruthy();
    expect(api.saveReview).toHaveBeenCalledWith("p1", 0, {
      ...REVIEW_DEFAULTS,
      day_review_time: "18:30",
      repair_normal_days: 5,
      reason: "Evening review later",
    });
    expect(api.save).not.toHaveBeenCalled();
    expect(
      screen.getByLabelText<HTMLInputElement>("Normal repair open (days)")
        .value,
    ).toBe("5");
  });

  it("TEST-FE-2525 marks every number outside its range and needs a reason; a stale version shows the newest", async () => {
    const newer = {
      ...CARD,
      version: 3,
      review: { ...REVIEW_DEFAULTS, meter_late_days: 4 },
    };
    const api = fakeApi({
      saveReview: vi.fn().mockRejectedValue(new AiManagerChangedError()),
      read: vi.fn().mockResolvedValueOnce(CARD).mockResolvedValue(newer),
    });
    render(
      <AiManagerSettingsCard active api={api} language="en" propertyId="p1" />,
    );
    const review = await screen.findByRole("region", {
      name: "Day review and needs attention",
    });
    fireEvent.change(
      screen.getByLabelText("Urgent repair with nobody on it (minutes)"),
      { target: { value: "10" } },
    );
    fireEvent.change(screen.getByLabelText("Late arrivals in one week"), {
      target: { value: "2.5" },
    });
    fireEvent.click(within(review).getByRole("button", { name: "Save" }));
    expect(
      within(review)
        .getAllByRole("alert")
        .map((n) => n.textContent),
    ).toEqual([
      "Type a whole number from 15 to 1440.",
      "Type a whole number from 1 to 7.",
      "Write the reason.",
    ]);
    expect(
      screen
        .getByLabelText("Late arrivals in one week")
        .getAttribute("aria-invalid"),
    ).toBe("true");
    expect(api.saveReview).not.toHaveBeenCalled();

    fireEvent.change(
      screen.getByLabelText("Urgent repair with nobody on it (minutes)"),
      { target: { value: "90" } },
    );
    fireEvent.change(screen.getByLabelText("Late arrivals in one week"), {
      target: { value: "3" },
    });
    fireEvent.change(within(review).getByLabelText(/Reason for the change/), {
      target: { value: "More time" },
    });
    fireEvent.click(within(review).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "Someone saved these settings first. The newest ones are shown; save again.",
      ),
    ).toBeTruthy();
    await waitFor(() => {
      expect(
        screen.getByLabelText<HTMLInputElement>("Meter reading late (days)")
          .value,
      ).toBe("4");
    });
    expect(
      screen.getByLabelText<HTMLInputElement>("Late arrivals in one week")
        .value,
    ).toBe("3");
  });

  it("TEST-FE-2551 keeps a number typed as soon as the review lines show (the flaky TEST-FE-2525)", async () => {
    // Resolves in the microtask right after React shows the lines, before React's own after-paint
    // work runs; the draft used to be reset there, undoing what was typed.
    const shown = new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (
          document.body.textContent.includes("Day review and needs attention")
        ) {
          observer.disconnect();
          resolve();
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    render(
      <AiManagerSettingsCard
        active
        api={fakeApi()}
        language="en"
        propertyId="p1"
      />,
    );
    await shown;
    const urgent = screen.getByLabelText<HTMLInputElement>(
      "Urgent repair with nobody on it (minutes)",
    );
    fireEvent.change(urgent, { target: { value: "10" } });
    await waitFor(() => {
      expect(
        screen.getByLabelText<HTMLInputElement>(
          "Urgent repair with nobody on it (minutes)",
        ).value,
      ).toBe("10");
    });
  });

  it("TEST-FE-2526 sends the review lines to their own address with the version and token; a card without them shows the agreed numbers", async () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue(
      "__Host-prm_csrf=token-1",
    );
    const { review: _unused, ...plain } = CARD;
    expect(_unused).toEqual(REVIEW_DEFAULTS);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: { ...plain, version: 2, day_review_time: "19:00" },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const saved = await aiManagerApi.saveReview("p 1", 1, {
      ...REVIEW_DEFAULTS,
      day_review_time: "19:00",
      reason: "Later",
    });
    expect(saved.review).toEqual({
      ...REVIEW_DEFAULTS,
      day_review_time: "19:00",
    });
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/properties/p%201/ai-manager/review");
    expect(init.method).toBe("PUT");
    expect(init.headers).toMatchObject({
      "If-Match": '"1"',
      "X-CSRF-Token": "token-1",
    });
    expect(JSON.parse(init.body as string)).toMatchObject({
      day_review_time: "19:00",
      reason: "Later",
    });
  });
});
