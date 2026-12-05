// AI staff design PR 3 (DL-367): one page per AI, with its head, tabs and the Owner's On and Off
// switch; the settings moved from Administration, Settings into each page.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountantAiChangedError } from "../accountantai/accountantAiClient";
import { NeedsYou } from "../aioffice/AiTeam";
import {
  type AiOfficeDay,
  AiOfficeForbiddenError,
} from "../aioffice/aiOfficeClient";
import type { AiManagerApi, AiManagerCard } from "../aimanager/aiManagerClient";
import type { ReportsGroupApi } from "../aimanager/reportsGroupClient";
import type { FrontDeskAiApi } from "../frontdeskai/frontDeskAiClient";
import { pageAllowed, pageName } from "../shell/navigation";
import type {
  TenantHelperApi,
  TenantHelperCard,
} from "../tenanthelper/tenantHelperClient";
import type { AiStaffId } from "./AiFace";
import { aiPageHash } from "./aiPages";
import { type AiPower, AiStaffPage, switchFailure } from "./AiStaffPage";
import {
  accountantAiPower,
  AiManagerPage,
  aiManagerPower,
  frontDeskAiPower,
  TenantHelperPage,
  tenantHelperPower,
} from "./staffPages";

beforeEach(() => {
  window.location.hash = "";
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function staffCard(
  staff: AiStaffId,
  enabled = true,
  percent: number | null = 80,
): AiOfficeDay["staff"][number] {
  return {
    staff,
    enabled,
    counts: { answers: 41, handovers: 2 },
    books: null,
    history: percent !== null,
    month_cost: percent === null ? null : "$24.10",
    monthly_limit: percent === null ? null : "$30.00",
    month_used_percent: percent,
  };
}

function dayOf(cards: AiOfficeDay["staff"]): AiOfficeDay {
  return {
    day: "2026-12-04",
    today: "2026-12-04",
    can_give: false,
    can_faq: false,
    staff: cards,
    suggestions: [],
    tasks: [],
    questions: [],
    handovers: [],
    faq: [],
  };
}

function office(cards: AiOfficeDay["staff"]) {
  return {
    day: vi.fn().mockResolvedValue(dayOf(cards)),
    reports: vi.fn().mockResolvedValue({
      day: "2026-12-04",
      today: "2026-12-04",
      search: null,
      counts: {},
      items: [],
    }),
    decide: vi.fn(),
    faqDecide: vi.fn(),
  };
}

function power(): AiPower & { turn: ReturnType<typeof vi.fn> } {
  return {
    turn: vi.fn().mockResolvedValue(undefined),
    onText: () => "On: the AI answers.",
    offText: () => "Off: the bot shows the menu.",
  };
}

function showPage(
  staff: AiStaffId,
  {
    capabilities = null as ReadonlySet<string> | null,
    officeApi = office([staffCard(staff)]),
    switcher = power(),
  } = {},
) {
  const chats = vi.fn((shown: boolean) => (
    <p>{shown ? "Chats shown" : "Chats hidden"}</p>
  ));
  const settings = vi.fn(() => <p>The settings cards</p>);
  render(
    <AiStaffPage
      active
      capabilities={capabilities}
      chats={chats}
      language="en"
      office={officeApi}
      power={switcher}
      propertyId="p1"
      settings={settings}
      staff={staff}
    />,
  );
  return { chats, settings, officeApi, switcher };
}

const HELPER: TenantHelperCard = {
  enabled: true,
  monthly_limit_usd_cents: 3000,
  daily_answers_per_tenant: 20,
  version: 7,
  month_cost: "$24.10",
  month_used_percent: 80,
};

describe("One page per AI", () => {
  it("TEST-FE-2684 each AI page has its face, name, AI mark, the mock-up's line, its status and a Back to AI team link, and the tabs Today, Chats and Settings (Work log for the Accountant AI)", async () => {
    showPage("TENANT_HELPER");
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Tenant helper");
    expect(
      screen.getByText(
        "Answers tenants in the Tenant bot, in Khmer and English. Passes what it does not know to the office.",
      ),
    ).toBeTruthy();
    const face = document.querySelector("svg.ais-face");
    expect(face?.getAttribute("data-staff")).toBe("TENANT_HELPER");
    expect(face?.getAttribute("width")).toBe("56");
    expect(
      document.querySelector(".ais-mark")?.getAttribute("aria-hidden"),
    ).toBe("true");
    expect(
      screen
        .getByRole("link", { name: "Back to AI team" })
        .getAttribute("href"),
    ).toBe("#/aioffice");
    expect((await screen.findByText("Near limit")).className).toContain(
      "ais-status",
    );
    expect(
      within(screen.getByRole("tablist", { name: "Tenant helper tabs" }))
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Today", "Chats", "Settings"]);
    expect(pageName("helperhistory", "en")).toBe("Tenant helper");
    expect(pageName("accountanthistory", "km")).toBe("AI គណនេយ្យករ");
    cleanup();
    showPage("ACCOUNTANT_AI");
    expect(
      within(screen.getByRole("tablist", { name: "Accountant AI tabs" }))
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Today", "Work log", "Settings"]);
  });

  it("TEST-FE-2685 without the AI's settings right (the Manager) the page has only Today and Chats and no switch; the settings right also opens the page", async () => {
    window.location.hash = "#/helperhistory?tab=settings";
    const { settings } = showPage("TENANT_HELPER", {
      capabilities: new Set(["tenant_helper.history", "ai_office.view"]),
    });
    expect(await screen.findByText("Near limit")).toBeTruthy();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Today",
      "Chats",
    ]);
    expect(
      screen.getByRole("tab", { name: "Today" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.queryByRole("switch")).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Change in Settings" }),
    ).toBeNull();
    expect(settings).not.toHaveBeenCalled();
    expect(
      pageAllowed("helperhistory", new Set(["tenant_helper.manage"])),
    ).toBe(true);
    expect(pageAllowed("deskhistory", new Set(["front_desk_ai.manage"]))).toBe(
      true,
    );
    expect(pageAllowed("helperhistory", new Set(["audit.view"]))).toBe(false);
  });

  it("TEST-FE-2686 the Owner's switch asks what Off means and a reason, then saves only On or Off and reads the day again", async () => {
    const { switcher, officeApi } = showPage("TENANT_HELPER");
    const toggle = await screen.findByRole("switch", {
      name: "Tenant helper On",
    });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    const box = await screen.findByRole("dialog", {
      name: "Turn off the Tenant helper?",
    });
    expect(
      within(box).getByText(
        "Off: the bot shows the menu. Nothing else changes, and you can change it back at any time.",
      ),
    ).toBeTruthy();
    expect(
      within(box).getByText("Kept in the history with your name and the time."),
    ).toBeTruthy();
    const reason = within(box).getByLabelText(/Reason for the change/);
    expect(reason.hasAttribute("required")).toBe(true);
    fireEvent.change(reason, { target: { value: "   " } });
    fireEvent.submit(reason.closest("form") ?? box);
    expect(await within(box).findByRole("alert")).toBeTruthy();
    expect(switcher.turn).not.toHaveBeenCalled();
    fireEvent.change(reason, {
      target: { value: "Near the month limit. Off until 1 January." },
    });
    fireEvent.submit(reason.closest("form") ?? box);
    expect(
      await screen.findByText("Saved. The Tenant helper is off."),
    ).toBeTruthy();
    expect(switcher.turn).toHaveBeenCalledWith(
      "p1",
      false,
      "Near the month limit. Off until 1 January.",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(officeApi.day).toHaveBeenCalledTimes(2);
    });
  });

  it("TEST-FE-2687 the switch saves each AI's settings back as they were read with only On or Off changed, and says why it could not save", async () => {
    const helper = {
      read: vi.fn().mockResolvedValue(HELPER),
      save: vi.fn().mockResolvedValue(HELPER),
    } as unknown as TenantHelperApi;
    await tenantHelperPower(helper).turn("p1", false, "Why");
    expect(helper.save).toHaveBeenCalledWith("p1", 7, {
      enabled: false,
      monthly_limit_usd_cents: 3000,
      daily_answers_per_tenant: 20,
      reason: "Why",
    });
    const manager = {
      read: vi.fn().mockResolvedValue({
        enabled: false,
        owner_telegram_user_id: 5550001,
        report_time: "07:30",
        big_payment_usd_cents: 50000,
        quiet_from: "22:00",
        quiet_until: "07:00",
        monthly_limit_usd_cents: 3000,
        version: 3,
      } as AiManagerCard),
      save: vi.fn().mockResolvedValue({}),
    } as unknown as AiManagerApi;
    await aiManagerPower(manager).turn("p1", true, "Back from leave");
    expect(manager.save).toHaveBeenCalledWith("p1", 3, {
      enabled: true,
      owner_telegram_user_id: 5550001,
      report_time: "07:30",
      big_payment_usd_cents: 50000,
      quiet_from: "22:00",
      quiet_until: "07:00",
      monthly_limit_usd_cents: 3000,
      reason: "Back from leave",
    });
    const desk = {
      read: vi.fn().mockResolvedValue({
        enabled: true,
        monthly_limit_usd_cents: 2000,
        daily_answers_per_person: 15,
        memory_days: 7,
        keep_months: 12,
        version: 1,
      }),
      save: vi.fn().mockResolvedValue({}),
    } as unknown as FrontDeskAiApi;
    await frontDeskAiPower(desk).turn("p1", false, "Closed");
    expect(desk.save).toHaveBeenCalledWith("p1", 1, {
      enabled: false,
      monthly_limit_usd_cents: 2000,
      daily_answers_per_person: 15,
      memory_days: 7,
      keep_months: 12,
      reason: "Closed",
    });
    expect(switchFailure(new AccountantAiChangedError())).toBe("changed");
    const accountant = accountantAiPower({
      read: vi.fn().mockResolvedValue({
        enabled: true,
        monthly_limit_usd_cents: 1000,
        version: 2,
      }),
      save: vi.fn().mockRejectedValue(new AccountantAiChangedError()),
      history: vi.fn(),
    });
    const switcher = { ...accountant, turn: vi.fn(accountant.turn) };
    showPage("ACCOUNTANT_AI", {
      officeApi: office([staffCard("ACCOUNTANT_AI", true, 10)]),
      switcher,
    });
    fireEvent.click(await screen.findByRole("switch"));
    const box = await screen.findByRole("dialog", {
      name: "Turn off the Accountant AI?",
    });
    expect(
      within(box).getByText(/^Off: no AI\. Bills are typed by hand/),
    ).toBeTruthy();
    const reason = within(box).getByLabelText(/Reason for the change/);
    fireEvent.change(reason, { target: { value: "Test" } });
    fireEvent.submit(reason.closest("form") ?? box);
    expect((await within(box).findByRole("alert")).textContent).toBe(
      "Someone changed these settings just now. Try again.",
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("TEST-FE-2688 Today shows the day's numbers and This month; Chats draws the history only while shown; Settings holds the moved settings cards", async () => {
    window.location.hash = "#/helperhistory";
    const { chats, settings } = showPage("TENANT_HELPER");
    const month = await screen.findByRole("region", { name: "This month" });
    expect(within(month).getByText("$24.10 of $30.00 (80%)")).toBeTruthy();
    expect(
      within(month).getByText("The AI Manager bot warns you at 80%."),
    ).toBeTruthy();
    expect(
      within(month)
        .getByRole("link", { name: "Change in Settings" })
        .getAttribute("href"),
    ).toBe("#/helperhistory?tab=settings");
    const numbers = screen.getByRole("region", {
      name: "Today, Friday 04/12/2026",
    });
    expect(
      within(numbers)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["41answered by the AI", "2passed to staff"]);
    expect(chats).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Chats" }));
    expect(await screen.findByText("Chats shown")).toBeTruthy();
    expect(window.location.hash).toBe("#/helperhistory?tab=chats");
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    expect(await screen.findByText("The settings cards")).toBeTruthy();
    expect(settings).toHaveBeenCalledWith(true);
    // Changed on purpose (DL-370): the tab says who sees it and where on and off is first, and
    // that only the layout changed at the end.
    expect(
      screen.getByText(
        "Only you see this tab. Changes work at once. To turn the Tenant helper on or off, use the switch at the top.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "These settings were in Administration, Settings before. Nothing in them has changed except the layout.",
      ),
    ).toBeTruthy();
    cleanup();

    window.location.hash = "#/helperhistory?tab=chats";
    const helper = {
      read: vi.fn().mockResolvedValue(HELPER),
      save: vi.fn(),
      history: vi
        .fn()
        .mockResolvedValue({ items: [], units: [], next_before: null }),
    } as unknown as TenantHelperApi;
    render(
      <TenantHelperPage
        active
        api={helper}
        capabilities={null}
        language="en"
        office={office([staffCard("TENANT_HELPER")])}
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("No chats yet.")).toBeTruthy();
    expect(helper.history).toHaveBeenCalledWith("p1", null, null);
    expect(helper.read).not.toHaveBeenCalled();
  });

  it("TEST-FE-2546 the AI Manager page's Settings tab shows the Reports group card under the AI Manager card (DL-293; moved from Administration, Settings by DL-367)", async () => {
    window.location.hash = "#/aihistory?tab=settings";
    const groupApi = {
      read: vi.fn(() =>
        Promise.resolve({
          state: "NOT_LINKED" as const,
          enabled: false,
          title: null,
          language: "en" as const,
          linked_at: null,
          linked_by_owner: false,
          broken_reason: null,
          broken_at: null,
          ai_manager_on: true,
          manager_set: false,
          manager_name: null,
          check: null,
          joined: [],
          last_post: null,
          topics: [],
          version: 0,
        }),
      ),
      save: vi.fn(),
      forget: vi.fn(),
    } as unknown as ReportsGroupApi;
    const aiApi = {
      read: vi.fn(() => new Promise<never>(() => undefined)),
      save: vi.fn(),
      saveManager: vi.fn(),
      saveReview: vi.fn(),
      history: vi.fn(),
    } as unknown as AiManagerApi;
    render(
      <AiManagerPage
        active
        api={aiApi}
        capabilities={new Set(["ai_manager.manage"])}
        groupApi={groupApi}
        language="en"
        office={office([staffCard("AI_MANAGER")])}
        propertyId="property-1"
      />,
    );
    expect(
      await screen.findByRole("heading", { name: "Reports group" }),
    ).toBeTruthy();
    expect(groupApi.read).toHaveBeenCalledWith("property-1");
    expect(aiApi.read).toHaveBeenCalledWith("property-1");
    expect(aiApi.history).not.toHaveBeenCalled();
  });

  it("TEST-FE-2689 the addresses: the menu and old links open Today, links that meant the history open Chats, and a person who may not read AI team sees why Today is empty", async () => {
    expect(aiPageHash("AI_MANAGER", "today")).toBe("#/aihistory");
    expect(aiPageHash("FRONT_DESK_AI", "chats")).toBe(
      "#/deskhistory?tab=chats",
    );
    expect(aiPageHash("ACCOUNTANT_AI", "settings")).toBe(
      "#/accountanthistory?tab=settings",
    );
    window.location.hash = "#/deskhistory";
    const forbidden = {
      ...office([]),
      day: vi.fn().mockRejectedValue(new AiOfficeForbiddenError()),
    };
    showPage("FRONT_DESK_AI", {
      capabilities: new Set(["front_desk_ai.history"]),
      officeApi: forbidden,
    });
    expect(
      await screen.findByText(
        "Today's work and the cost show on AI team, for the Owner and the Manager.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("tab", { name: "Today" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(document.querySelector(".ais-status")).toBeNull();
    cleanup();

    // On AI team, a card for an AI near its limit opens that AI's Chats tab.
    const day = dayOf([staffCard("TENANT_HELPER", true, 85)]);
    render(
      <NeedsYou
        actions={{
          canGive: false,
          canFaq: false,
          busy: false,
          onGive: vi.fn(),
          onNotNow: vi.fn(),
          onFaq: vi.fn(),
          onOpen: vi.fn(),
        }}
        data={day}
        language="en"
      />,
    );
    expect(
      screen
        .getByRole("link", { name: "Open the history" })
        .getAttribute("href"),
    ).toBe("#/helperhistory?tab=chats");
  });
});
