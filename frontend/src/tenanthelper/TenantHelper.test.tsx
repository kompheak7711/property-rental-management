// Tenant helper step 6 (DL-274): the Owner's settings tab and the Tenant helper history page.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { pageAllowed } from "../shell/navigation";
import { answersFromText, TenantHelperSettingsCard } from "./TenantHelperCard";
import {
  helperMarks,
  helperRows,
  TenantHelperHistoryPage,
} from "./TenantHelperHistoryPage";
import {
  type HelperMessage,
  type HelperReport,
  type TenantHelperApi,
  type TenantHelperCard,
  TenantHelperChangedError,
  TenantHelperForbiddenError,
  tenantHelperApi,
} from "./tenantHelperClient";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const CARD: TenantHelperCard = {
  enabled: false,
  monthly_limit_usd_cents: 3000,
  daily_answers_per_tenant: 20,
  version: 0,
  month_cost: "$9.40",
  month_used_percent: 31,
};

function message(
  id: string,
  kind: HelperMessage["kind"],
  body: string,
  extra: Partial<HelperMessage> = {},
): HelperMessage {
  return {
    id,
    occurred_at: "2026-11-24T02:12:00+00:00",
    kind,
    reply_to: null,
    unit_id: "u-205",
    unit_number: "A205",
    tenant_name: "Chan Sreyneang",
    body,
    reason: null,
    summary: null,
    report: null,
    cost: "$0.00",
    ...extra,
  };
}

const UNITS = [
  { unit_id: "u-102", unit_number: "A102" },
  { unit_id: "u-205", unit_number: "A205" },
];

function fakeApi(overrides: Partial<TenantHelperApi> = {}): TenantHelperApi {
  return {
    read: vi.fn().mockResolvedValue(CARD),
    save: vi
      .fn()
      .mockImplementation((_property: string, version: number, change) =>
        Promise.resolve({ ...CARD, ...change, version: version + 1 }),
      ),
    history: vi
      .fn()
      .mockResolvedValue({ items: [], units: UNITS, next_before: null }),
    ...overrides,
  };
}

describe("Tenant helper settings tab", () => {
  it("TEST-FE-2406 shows the saved values, the month's cost and what Off means", async () => {
    render(
      <TenantHelperSettingsCard
        active
        api={fakeApi()}
        language="en"
        propertyId="p1"
      />,
    );
    expect(
      await screen.findByText(
        "Only the Owner sees this tab. Changes take effect at once.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByLabelText<HTMLInputElement>("Monthly AI cost limit").value,
    ).toBe("30.00");
    expect(
      screen.getByLabelText<HTMLInputElement>("AI answers per tenant per day")
        .value,
    ).toBe("20");
    expect(
      screen.getByText(
        "Used this month: $9.40 (31%). The AI Manager bot warns you at 80%.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/Off: the Tenant bot works exactly as today/),
    ).toBeTruthy();
    expect(
      screen.getByLabelText("Monthly AI cost limit").closest(".ui-money")
        ?.textContent,
    ).toContain("$");
  });

  it("TEST-FE-2407 marks every wrong field at once, then saves with the version", async () => {
    const api = fakeApi();
    render(
      <TenantHelperSettingsCard
        active
        api={api}
        language="en"
        propertyId="p1"
      />,
    );
    await screen.findByLabelText("Tenant helper on");
    fireEvent.click(screen.getByLabelText("Tenant helper on"));
    expect(
      screen.getByText(/On: linked tenants can type questions/),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Monthly AI cost limit"), {
      target: { value: "thirty" },
    });
    fireEvent.change(screen.getByLabelText("AI answers per tenant per day"), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getAllByRole("alert").map((n) => n.textContent)).toEqual([
      "Type an amount like 30.00.",
      "Type a whole number from 1 to 200.",
      "Write why you make this change.",
    ]);
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Monthly AI cost limit"), {
      target: { value: "25.50" },
    });
    fireEvent.change(screen.getByLabelText("AI answers per tenant per day"), {
      target: { value: "15" },
    });
    fireEvent.change(screen.getByLabelText(/Reason for the change/), {
      target: { value: "Start the Tenant helper test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Saved. The Tenant helper is on."),
    ).toBeTruthy();
    expect(api.save).toHaveBeenCalledWith("p1", 0, {
      enabled: true,
      monthly_limit_usd_cents: 2550,
      daily_answers_per_tenant: 15,
      reason: "Start the Tenant helper test",
    });
  });

  it("TEST-FE-2408 reads the newest settings when someone saved first", async () => {
    const api = fakeApi({
      save: vi.fn().mockRejectedValue(new TenantHelperChangedError()),
    });
    render(
      <TenantHelperSettingsCard
        active
        api={api}
        language="en"
        propertyId="p1"
      />,
    );
    await screen.findByLabelText("Tenant helper on");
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
  });

  it("TEST-FE-2409 says the person has no right when the server refuses", async () => {
    render(
      <TenantHelperSettingsCard
        active
        api={fakeApi({
          read: vi.fn().mockRejectedValue(new TenantHelperForbiddenError()),
        })}
        language="en"
        propertyId="p1"
      />,
    );
    expect(
      await screen.findByText("You do not have the right to see this."),
    ).toBeTruthy();
  });

  it("TEST-FE-2410 shows Khmer words when the person picked Khmer", async () => {
    render(
      <TenantHelperSettingsCard
        active
        api={fakeApi()}
        language="km"
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("ជំនួយការ AI អ្នកជួល")).toBeTruthy();
    expect(screen.getByRole("button", { name: "រក្សាទុក" })).toBeTruthy();
  });
});

describe("Tenant helper history", () => {
  it("TEST-FE-2411 puts each reply beside its question with the Unit, tenant, marks and cost", async () => {
    render(
      <TenantHelperHistoryPage
        active
        api={fakeApi({
          history: vi.fn().mockResolvedValue({
            items: [
              message(
                "h1",
                "HANDOFF",
                "I have passed your message to our office.",
                {
                  reply_to: "q1",
                  reason: "MONEY_DISPUTE",
                  summary: "Asks to pay next week.",
                  cost: "$0.01",
                },
              ),
              message("q1", "QUESTION", "Can I pay next week?"),
              message("a2", "ANSWER", "You have 2 unpaid Invoices.", {
                reply_to: "q2",
                cost: "$0.02",
              }),
              message("q2", "QUESTION", "How much do I owe?"),
            ],
            units: UNITS,
            next_before: null,
          }),
        })}
        language="en"
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("Can I pay next week?")).toBeTruthy();
    const [, handedRow, answeredRow] = screen.getAllByRole("row");
    expect(screen.getAllByRole("row")).toHaveLength(3);
    if (handedRow === undefined || answeredRow === undefined) {
      throw new Error("rows missing");
    }
    const handed = within(handedRow);
    expect(handed.getByText("A205")).toBeTruthy();
    // DL-365: the tenant is in its own column and, for an iPad, under the Unit.
    expect(handed.getAllByText("Chan Sreyneang")).toHaveLength(2);
    expect(handed.getByText("Passed to office: Money dispute")).toBeTruthy();
    expect(handed.getByText("AI summary: Asks to pay next week.")).toBeTruthy();
    expect(handed.getByText("$0.01")).toBeTruthy();
    const answered = within(answeredRow);
    expect(answered.getByText("You have 2 unpaid Invoices.")).toBeTruthy();
    expect(answered.getByText("–")).toBeTruthy();
    expect(answered.getByText("$0.02")).toBeTruthy();
  });

  it("TEST-FE-2671 (DL-365) wraps the question, the answer with its AI summary and the marks, and puts the tenant under the Unit for an iPad, so the cost stays in view", async () => {
    render(
      <TenantHelperHistoryPage
        active
        api={fakeApi({
          history: vi.fn().mockResolvedValue({
            items: [
              message(
                "h1",
                "HANDOFF",
                "I have passed your message to our office. They will answer you soon.",
                {
                  reply_to: "q1",
                  reason: "MONEY_DISPUTE",
                  summary:
                    "Asks to pay next week because the salary comes late.",
                  cost: "$0.01",
                },
              ),
              message(
                "q1",
                "QUESTION",
                "My salary comes late this month. Can I pay the rent next week?",
              ),
            ],
            units: UNITS,
            next_before: null,
          }),
        })}
        language="en"
        propertyId="p1"
      />,
    );
    const question = await screen.findByText(
      "My salary comes late this month. Can I pay the rent next week?",
    );
    const answer = screen.getByText(/^I have passed your message/);
    const summary = screen.getByText(/^AI summary: Asks to pay next week/);
    expect(question.closest("td")?.classList.contains("wrap")).toBe(true);
    expect(answer.closest("td")?.classList.contains("wrap")).toBe(true);
    expect(summary.closest("td")).toBe(answer.closest("td"));
    expect(
      screen
        .getByText("Passed to office: Money dispute")
        .closest("td")
        ?.classList.contains("ui-marks"),
    ).toBe(true);
    const tenantUnderUnit = screen
      .getAllByText("Chan Sreyneang")
      .find((name) => name.classList.contains("ui-phone"));
    expect(tenantUnderUnit?.closest("td")?.textContent).toContain("A205");
    expect(screen.getByRole("table").classList.contains("ui-helperlist")).toBe(
      true,
    );
    expect(
      screen.getByText("$0.01").closest("td")?.classList.contains("wrap"),
    ).toBe(false);
  });

  it("TEST-FE-2412 marks a filled Problem report as sent, not sent or waiting, and urgent", () => {
    const report: HelperReport = {
      type_name_en: "Air-con",
      type_name_kh: "ម៉ាស៊ីនត្រជាក់",
      urgent: false,
      sent: true,
      report_number: "UP000158",
      expired: false,
    };
    const words = (extra: Partial<HelperReport>) =>
      helperMarks("en", {
        message: message("q", "QUESTION", "x", {
          report: { ...report, ...extra },
        }),
        reply: null,
      }).map(([tone, text]) => `${tone}:${text}`);
    expect(words({})).toEqual([
      "ok:Problem report filled",
      "ok:Sent: UP000158",
    ]);
    expect(words({ sent: false, report_number: null, expired: true })).toEqual([
      "ok:Problem report filled",
      "warn:Not sent",
    ]);
    expect(words({ sent: false, report_number: null, urgent: true })).toEqual([
      "ok:Problem report filled",
      "info:Waiting for Send",
      "err:Urgent",
    ]);
    expect(
      helperMarks("en", {
        message: message("q", "QUESTION", "x"),
        reply: message("l", "LIMIT", "Please use the buttons."),
      }),
    ).toEqual([["warn", "Limit reached"]]);
  });

  it("TEST-FE-2413 filters by Unit and says when a Unit has no chats", async () => {
    const history = vi
      .fn()
      .mockResolvedValueOnce({
        items: [message("q1", "QUESTION", "How much do I owe?")],
        units: UNITS,
        next_before: null,
      })
      .mockResolvedValueOnce({ items: [], units: UNITS, next_before: null });
    render(
      <TenantHelperHistoryPage
        active
        api={fakeApi({ history })}
        language="en"
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("How much do I owe?")).toBeTruthy();
    expect(screen.getByText("No answer yet")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Unit"), {
      target: { value: "u-102" },
    });
    expect(await screen.findByText("No chats for this Unit.")).toBeTruthy();
    expect(history).toHaveBeenLastCalledWith("p1", "u-102", null);
  });

  it("TEST-FE-2414 pages older chats", async () => {
    const history = vi
      .fn()
      .mockResolvedValueOnce({
        items: [message("q1", "QUESTION", "Newest question")],
        units: UNITS,
        next_before: "2026-11-24T00:30:00+00:00",
      })
      .mockResolvedValueOnce({
        items: [message("q0", "QUESTION", "Older question")],
        units: UNITS,
        next_before: null,
      });
    render(
      <TenantHelperHistoryPage
        active
        api={fakeApi({ history })}
        language="en"
        propertyId="p1"
      />,
    );
    await screen.findByText("Newest question");
    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    expect(await screen.findByText("Older question")).toBeTruthy();
    expect(screen.getByText("Newest question")).toBeTruthy();
    expect(history).toHaveBeenLastCalledWith(
      "p1",
      null,
      "2026-11-24T00:30:00+00:00",
    );
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("TEST-FE-2415 keeps a reply whose question is on an older page", () => {
    const late = message("a9", "ANSWER", "Late", { reply_to: "q-old" });
    expect(helperRows([late])).toEqual([{ message: late, reply: null }]);
  });

  it("TEST-FE-2416 shows no chats yet, and the refusal without the right", async () => {
    render(
      <TenantHelperHistoryPage
        active
        api={fakeApi()}
        language="en"
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("No chats yet.")).toBeTruthy();
    cleanup();
    render(
      <TenantHelperHistoryPage
        active
        api={fakeApi({
          history: vi.fn().mockRejectedValue(new TenantHelperForbiddenError()),
        })}
        language="en"
        propertyId="p1"
      />,
    );
    expect(
      await screen.findByText("You do not have the right to see this."),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Unit")).toBeNull();
  });
});

describe("Tenant helper client and rights", () => {
  it("TEST-FE-2417 the history is for the Owner and the Manager right; the Settings tab for the Owner right, which also opens the Tenant helper page (DL-367)", () => {
    expect(pageAllowed("helperhistory", new Set(["audit.view"]))).toBe(false);
    expect(
      pageAllowed("helperhistory", new Set(["tenant_helper.manage"])),
    ).toBe(true);
    expect(
      pageAllowed("helperhistory", new Set(["tenant_helper.history"])),
    ).toBe(true);
    expect(pageAllowed("settings", new Set(["tenant_helper.manage"]))).toBe(
      true,
    );
  });

  it("TEST-FE-2418 reads whole answers per day from 1 to 200 only", () => {
    expect(answersFromText("20")).toBe(20);
    expect(answersFromText(" 200 ")).toBe(200);
    expect(answersFromText("0")).toBeNull();
    expect(answersFromText("201")).toBeNull();
    expect(answersFromText("2.5")).toBeNull();
  });

  it("TEST-FE-2419 saves with the version and the CSRF token, and reads the history by Unit", async () => {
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
          JSON.stringify({
            data: {
              items: [
                {
                  ...message("q1", "QUESTION", "Hi"),
                  reason: "SOMETHING_NEW",
                  report: null,
                },
              ],
              units: UNITS,
              next_before: null,
            },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    const saved = await tenantHelperApi.save("p 1", 0, {
      enabled: true,
      monthly_limit_usd_cents: 3000,
      daily_answers_per_tenant: 20,
      reason: "Test",
    });
    expect(saved.version).toBe(1);
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/properties/p%201/tenant-helper");
    expect(init.method).toBe("PUT");
    expect(init.headers).toMatchObject({
      "If-Match": '"0"',
      "X-CSRF-Token": "token-1",
    });
    const page = await tenantHelperApi.history("p1", "u-205", null);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/properties/p1/tenant-helper/history?limit=50&unit_id=u-205",
    );
    // A reason the app does not know is not shown.
    expect(page.items[0]?.reason).toBeNull();
    expect(page.units).toEqual(UNITS);
  });

  it("TEST-FE-2420 maps 403 and 412 to their errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response("{}", { status: 403 }))
        .mockResolvedValueOnce(new Response("{}", { status: 412 })),
    );
    await expect(tenantHelperApi.read("p1")).rejects.toBeInstanceOf(
      TenantHelperForbiddenError,
    );
    vi.spyOn(document, "cookie", "get").mockReturnValue(
      "__Host-prm_csrf=token-1",
    );
    await expect(
      tenantHelperApi.save("p1", 0, {
        enabled: false,
        monthly_limit_usd_cents: 3000,
        daily_answers_per_tenant: 20,
        reason: "x",
      }),
    ).rejects.toBeInstanceOf(TenantHelperChangedError);
  });
});
