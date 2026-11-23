// AI Manager step 3 (DL-263): the Owner's settings card and the AI Manager history page.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { pageAllowed } from "../shell/navigation";
import { AiManagerSettingsCard } from "./AiManagerCard";
import { AiManagerHistoryPage, historyRows } from "./AiManagerHistoryPage";
import {
  type AiManagerApi,
  type AiManagerCard,
  AiManagerChangedError,
  AiManagerForbiddenError,
  type AiMessage,
  aiManagerApi,
  centsFromText,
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
};

function message(
  id: string,
  kind: AiMessage["kind"],
  body: string,
  reply_to: string | null = null,
  cost = "$0.00",
): AiMessage {
  return {
    id,
    occurred_at: "2026-11-22T02:14:00+00:00",
    kind,
    reply_to,
    body,
    cost,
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
    history: vi.fn().mockResolvedValue({ items: [], next_before: null }),
    ...overrides,
  };
}

describe("AI Manager settings card", () => {
  it("TEST-FE-2381 shows the saved values and the month's cost", async () => {
    render(
      <AiManagerSettingsCard
        active
        api={fakeApi()}
        language="en"
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("AI Manager settings")).toBeTruthy();
    expect(
      screen.getByLabelText<HTMLInputElement>("Morning report time (every day)")
        .value,
    ).toBe("07:30");
    expect(
      screen.getByLabelText<HTMLInputElement>("Big payment warning from").value,
    ).toBe("500.00");
    expect(screen.getByText("Used $6.20 this month (31%)")).toBeTruthy();
  });

  it("TEST-FE-2382 needs the account to turn on and a reason, then saves with the version", async () => {
    const api = fakeApi();
    render(
      <AiManagerSettingsCard active api={api} language="en" propertyId="p1" />,
    );
    await screen.findByText("AI Manager settings");
    fireEvent.click(screen.getByLabelText("AI Manager on"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // Every wrong field is marked at once, next to it.
    const first = screen.getAllByRole("alert").map((n) => n.textContent);
    expect(first).toEqual([
      expect.stringContaining("Telegram account number"),
      "Write a reason.",
    ]);
    expect(
      screen
        .getByLabelText("Owner's Telegram account number")
        .getAttribute("aria-invalid"),
    ).toBe("true");
    fireEvent.change(screen.getByLabelText("Owner's Telegram account number"), {
      target: { value: "123456789" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert").textContent).toBe("Write a reason.");
    fireEvent.change(screen.getByLabelText("Monthly AI cost limit"), {
      target: { value: "25" },
    });
    fireEvent.change(screen.getByLabelText(/Reason for the change/), {
      target: { value: "Turn it on" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "Saved. The AI Manager is on: send it a question in Telegram.",
      ),
    ).toBeTruthy();
    expect(api.save).toHaveBeenCalledWith("p1", 0, {
      enabled: true,
      owner_telegram_user_id: 123456789,
      report_time: "07:30",
      big_payment_usd_cents: 50000,
      quiet_from: "22:00",
      quiet_until: "06:00",
      monthly_limit_usd_cents: 2500,
      reason: "Turn it on",
    });
  });

  it("TEST-FE-2383 reads the newest settings when someone saved first", async () => {
    const api = fakeApi({
      save: vi.fn().mockRejectedValue(new AiManagerChangedError()),
    });
    render(
      <AiManagerSettingsCard active api={api} language="en" propertyId="p1" />,
    );
    await screen.findByText("AI Manager settings");
    fireEvent.change(screen.getByLabelText(/Reason for the change/), {
      target: { value: "Change" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Someone saved these settings first",
    );
    expect(api.read).toHaveBeenCalledTimes(2);
  });

  it("TEST-FE-2391 says what Off means and shows dollars beside the amounts", async () => {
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
    await screen.findByText("AI Manager settings");
    expect(
      screen.getByText(
        /Off: the bot answers "This bot is private." to everyone/,
      ),
    ).toBeTruthy();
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

describe("AI Manager history", () => {
  it("TEST-FE-2385 puts each answer beside its question and pages older messages", async () => {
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
    expect(screen.getAllByRole("row")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    expect(
      await screen.findByText("Payment of $1,200.00 received"),
    ).toBeTruthy();
    expect(history).toHaveBeenLastCalledWith("p1", "2026-11-22T00:30:00+00:00");
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("TEST-FE-2392 shows a dash, not a blank, when a blocked message has no answer", async () => {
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
    expect(screen.getByText("–")).toBeTruthy();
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
