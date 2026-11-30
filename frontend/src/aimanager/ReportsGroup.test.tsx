// All reports in one place, step 2 (DL-293): the Owner's Reports group card on Settings,
// AI staff, and its client.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ReportsGroupCard } from "./ReportsGroupCard";
import {
  type ReportsGroupApi,
  type ReportsGroupCard as Card,
  ReportsGroupChangedError,
  ReportsGroupForbiddenError,
  ReportsGroupNotLinkedError,
  ReportsGroupRequestError,
  reportsGroupApi,
  reportsGroupCard,
} from "./reportsGroupClient";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const NOT_LINKED: Card = {
  state: "NOT_LINKED",
  enabled: false,
  title: null,
  language: "en",
  linked_at: null,
  linked_by_owner: false,
  broken_reason: null,
  broken_at: null,
  ai_manager_on: true,
  manager_set: true,
  manager_name: "Sopheap",
  check: null,
  joined: [],
  last_post: null,
  topics: [],
  version: 0,
};

const CHECK = {
  checked_at: "2026-11-30T05:30:00+00:00",
  owner_in: true,
  manager_in: true,
  others: 0,
};

const LINKED: Card = {
  ...NOT_LINKED,
  state: "LINKED",
  enabled: true,
  title: "CHETANA Reports",
  linked_at: "2026-11-30T04:58:00+00:00",
  linked_by_owner: true,
  check: CHECK,
  last_post: { at: "2026-11-30T11:00:00+00:00", topic: "DAILY" },
  topics: ["DAILY", "URGENT", "MONEY", "TASKS", "AI_STAFF"],
  version: 3,
};

function fakeApi(card: Card, overrides: Partial<ReportsGroupApi> = {}) {
  let current = card;
  const api = {
    read: vi.fn(() => Promise.resolve(current)),
    save: vi.fn(
      (
        _property: string,
        version: number,
        change: { enabled: boolean; language: "en" | "km" },
      ) => {
        current = { ...current, ...change, version: version + 1 };
        return Promise.resolve(current);
      },
    ),
    forget: vi.fn((_property: string, version: number) => {
      current = { ...NOT_LINKED, version: version + 1 };
      return Promise.resolve(current);
    }),
    ...overrides,
  };
  return api;
}

function show(api: ReportsGroupApi, language: "en" | "km" = "en") {
  render(
    <ReportsGroupCard
      active
      api={api}
      language={language}
      propertyId="property-1"
    />,
  );
}

describe("Reports group card", () => {
  it("TEST-FE-2534 shows the four Telegram steps while no group is linked, and asks to turn on the AI Manager first", async () => {
    show(fakeApi({ ...NOT_LINKED, ai_manager_on: false }));
    expect(
      await screen.findByRole("heading", { name: "Reports group" }),
    ).toBeTruthy();
    expect(screen.getByText("Not linked").className).toContain("neutral");
    const steps = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(steps.map((step) => step.textContent)).toEqual([
      "In Telegram, make a new group. Add the CHETANA Manager bot and your Manager.",
      "Open the group, tap its name, Edit, and turn on Topics.",
      'Tap Administrators, Add Admin, pick the bot. Keep "Manage topics" on.',
      "Send /link in the group. This card then shows the group.",
    ]);
    expect(screen.getByText(/Turn on the AI Manager above first/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Forget this group" }),
    ).toBeNull();
  });

  it("TEST-FE-2535 shows the linked group, who is in it, the topics, the last post and the language", async () => {
    show(fakeApi(LINKED));
    expect(await screen.findByText("CHETANA Reports")).toBeTruthy();
    expect(screen.getByText("Linked", { selector: ".ui-chip" })).toBeTruthy();
    expect(screen.getByText("30/11/2026 11:58 by you")).toBeTruthy();
    expect(screen.getByText("In the group")).toBeTruthy();
    expect(screen.getByText("In the group (Sopheap)")).toBeTruthy();
    expect(screen.getByText("0")).toBeTruthy();
    expect(
      screen.getByText("Daily reports, Urgent, Money, Tasks, AI staff"),
    ).toBeTruthy();
    expect(screen.getByText("30/11/2026 18:00, Daily reports")).toBeTruthy();
    const select = screen.getByLabelText<HTMLSelectElement>(
      "Language of the reports",
    );
    expect(select.value).toBe("en");
    expect(
      screen.getByText("The 18:00 staff summary stays in Khmer."),
    ).toBeTruthy();
    expect(screen.queryByText(/Turn on the AI Manager/)).toBeNull();
  });

  it("TEST-FE-2536 says when the Owner or the Manager is not in the group yet, or no Manager is set", async () => {
    show(
      fakeApi({
        ...LINKED,
        manager_set: false,
        manager_name: null,
        check: { ...CHECK, owner_in: false, others: null },
        last_post: null,
        topics: [],
      }),
    );
    expect(
      await screen.findByText(
        "Not in the group: reports still go to the private chat",
      ),
    ).toBeTruthy();
    expect(screen.getByText("No Manager set")).toBeTruthy();
    expect(screen.getByText("Not checked yet")).toBeTruthy();
    expect(screen.getByText("None yet")).toBeTruthy();
    expect(screen.getByText("Nothing posted yet")).toBeTruthy();
  });

  it("TEST-FE-2537 turns the group off and on with the version read, and keeps the language", async () => {
    const api = fakeApi({ ...LINKED, language: "km" });
    show(api);
    fireEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    expect(
      await screen.findByText("Turned off. Reports go to your private chats."),
    ).toBeTruthy();
    expect(api.save).toHaveBeenLastCalledWith("property-1", 3, {
      enabled: false,
      language: "km",
    });
    expect(
      screen.getByText("Turned off", { selector: ".ui-chip" }),
    ).toBeTruthy();
    expect(
      screen.getByText(/The bot stays in the group and posts nothing/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    expect(
      await screen.findByText("Turned on. New reports go to the group."),
    ).toBeTruthy();
    expect(api.save).toHaveBeenLastCalledWith("property-1", 4, {
      enabled: true,
      language: "km",
    });
  });

  it("TEST-FE-2538 saves the language of the reports at once", async () => {
    const api = fakeApi(LINKED);
    show(api);
    fireEvent.change(await screen.findByLabelText("Language of the reports"), {
      target: { value: "km" },
    });
    expect(
      await screen.findByText("Saved. New reports use this language."),
    ).toBeTruthy();
    expect(api.save).toHaveBeenCalledWith("property-1", 3, {
      enabled: true,
      language: "km",
    });
    expect(
      screen.getByLabelText<HTMLSelectElement>("Language of the reports").value,
    ).toBe("km");
  });

  it("TEST-FE-2539 shows an orange line for each person who joined, and the number of other people", async () => {
    show(
      fakeApi({
        ...LINKED,
        check: { ...CHECK, others: 1 },
        joined: [{ name: "Rithy", at: "2026-11-30T05:04:00+00:00" }],
      }),
    );
    expect(
      await screen.findByText(
        "Someone else is in the group",
        { selector: ".ui-chip" },
        {},
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Rithy joined at 30/11/2026 12:04. If you did not add this person, remove them in Telegram. The bot told you in your private chat too.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("1").className).toContain("rg-warn");
    expect(
      screen.getByText(/Other people in the group can read every report/),
    ).toBeTruthy();
  });

  it("TEST-FE-2540 shows a red line when the link broke, says how to link again, and offers only Forget", async () => {
    show(
      fakeApi({
        ...LINKED,
        state: "BROKEN",
        broken_reason: "bot_removed",
        broken_at: "2026-12-02T03:14:00+00:00",
      }),
    );
    const notice = await screen.findByText(/The bot was removed from/);
    expect(notice.textContent).toBe(
      "The bot was removed from CHETANA Reports at 02/12/2026 10:14. Reports go to your private chats again. No report is lost: all are in the Reports list on the AI office page.",
    );
    expect(notice.closest(".ui-notice")?.className).toContain("err");
    expect(screen.getByText(/To link again/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Forget this group" }),
    ).toBeTruthy();
    expect(screen.queryByText(/Turn on the AI Manager/)).toBeNull();
  });

  it("TEST-FE-2541 asks before it forgets the group; Cancel keeps it", async () => {
    const api = fakeApi(LINKED);
    show(api);
    fireEvent.click(
      await screen.findByRole("button", { name: "Forget this group" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Forget this group?" });
    expect(
      within(dialog).getByText(/The app stops using CHETANA Reports/),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.forget).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Forget this group" }));
    fireEvent.click(screen.getByRole("button", { name: "Forget it" }));
    expect(
      await screen.findByText("Forgotten. Reports go to your private chats."),
    ).toBeTruthy();
    expect(api.forget).toHaveBeenCalledWith("property-1", 3);
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("TEST-FE-2542 shows the newest when someone changed the group first or it is not linked any more, and Try again after a failed read", async () => {
    const newer = { ...LINKED, enabled: false, version: 4 };
    const read = vi.fn<ReportsGroupApi["read"]>().mockResolvedValue(LINKED);
    show(
      fakeApi(LINKED, {
        read,
        save: vi.fn().mockRejectedValue(new ReportsGroupChangedError()),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    read.mockResolvedValue(newer);
    expect(
      await screen.findByText(
        "Someone changed the group first. The newest is shown.",
      ),
    ).toBeTruthy();
    await screen.findByRole("button", { name: "Turn on" });
    cleanup();

    const goneRead = vi.fn<ReportsGroupApi["read"]>().mockResolvedValue(LINKED);
    show(
      fakeApi(LINKED, {
        read: goneRead,
        forget: vi.fn().mockRejectedValue(new ReportsGroupNotLinkedError()),
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Forget this group" }),
    );
    goneRead.mockResolvedValue(NOT_LINKED);
    fireEvent.click(screen.getByRole("button", { name: "Forget it" }));
    expect(
      await screen.findByText(
        "This group is not linked any more. The newest is shown.",
      ),
    ).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    cleanup();

    const failing = fakeApi(LINKED, {
      read: vi
        .fn()
        .mockRejectedValueOnce(new ReportsGroupRequestError())
        .mockResolvedValue(LINKED),
    });
    show(failing);
    expect(
      await screen.findByText(
        "The Reports group could not be read or saved. Try again.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("CHETANA Reports")).toBeTruthy();
    cleanup();

    show(
      fakeApi(LINKED, {
        read: vi.fn().mockRejectedValue(new ReportsGroupForbiddenError()),
      }),
    );
    await waitFor(() => {
      expect(screen.queryByText("Loading…")).toBeNull();
    });
    expect(screen.queryByRole("heading", { name: "Reports group" })).toBeNull();
  });

  it("TEST-FE-2543 reads in Khmer", async () => {
    show(
      fakeApi({
        ...LINKED,
        check: { ...CHECK, others: 1 },
        joined: [{ name: "Rithy", at: "2026-11-30T05:04:00+00:00" }],
      }),
      "km",
    );
    expect(
      await screen.findByRole("heading", { name: "ក្រុមរបាយការណ៍" }),
    ).toBeTruthy();
    expect(screen.getByText("មានអ្នកផ្សេងនៅក្នុងក្រុម")).toBeTruthy();
    expect(screen.getByText(/Rithy បានចូលនៅ 30\/11\/2026 12:04/)).toBeTruthy();
    expect(
      screen.getByText(
        "របាយការណ៍ប្រចាំថ្ងៃ, បន្ទាន់, ប្រាក់, ការងារ, បុគ្គលិក AI",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "បិទ" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "បំភ្លេចក្រុមនេះ" }),
    ).toBeTruthy();
  });

  it("TEST-FE-2544 reads, saves and forgets at the Reports group address with the version and token", async () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue(
      "__Host-prm_csrf=token-1",
    );
    const answer = (data: unknown, status = 200) =>
      new Response(JSON.stringify({ data }), { status });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer({ ...LINKED, topics: ["DAILY", "SERVER"] }))
      .mockResolvedValueOnce(answer({ ...LINKED, enabled: false, version: 4 }))
      .mockResolvedValueOnce(answer({ ...NOT_LINKED, version: 5 }));
    vi.stubGlobal("fetch", fetchMock);

    const read = await reportsGroupApi.read("p 1");
    expect(read.topics).toEqual(["DAILY"]);
    const saved = await reportsGroupApi.save("p 1", 3, {
      enabled: false,
      language: "en",
    });
    expect(saved.enabled).toBe(false);
    const forgotten = await reportsGroupApi.forget("p 1", 4);
    expect(forgotten.state).toBe("NOT_LINKED");

    const calls = fetchMock.mock.calls as [string, RequestInit][];
    const [, [, put] = ["", {}], [, post] = ["", {}]] = calls;
    expect(calls.map(([path, init]) => [path, init.method])).toEqual([
      ["/properties/p%201/reports-group", "GET"],
      ["/properties/p%201/reports-group", "PUT"],
      ["/properties/p%201/reports-group/forget", "POST"],
    ]);
    expect(put.headers).toMatchObject({
      "If-Match": '"3"',
      "X-CSRF-Token": "token-1",
    });
    expect(JSON.parse(put.body as string)).toEqual({
      enabled: false,
      language: "en",
    });
    expect(post.headers).toMatchObject({ "If-Match": '"4"' });
  });

  it("TEST-FE-2545 turns refusals into their errors and refuses a card it does not know", async () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue(
      "__Host-prm_csrf=token-1",
    );
    const status = (code: number) =>
      vi.fn().mockResolvedValue(new Response("{}", { status: code }));
    vi.stubGlobal("fetch", status(403));
    await expect(reportsGroupApi.read("p")).rejects.toBeInstanceOf(
      ReportsGroupForbiddenError,
    );
    vi.stubGlobal("fetch", status(412));
    await expect(
      reportsGroupApi.save("p", 1, { enabled: true, language: "en" }),
    ).rejects.toBeInstanceOf(ReportsGroupChangedError);
    vi.stubGlobal("fetch", status(409));
    await expect(reportsGroupApi.forget("p", 1)).rejects.toBeInstanceOf(
      ReportsGroupNotLinkedError,
    );
    vi.stubGlobal("fetch", status(503));
    await expect(reportsGroupApi.read("p")).rejects.toBeInstanceOf(
      ReportsGroupRequestError,
    );
    expect(() => reportsGroupCard({ state: "MAYBE", version: 1 })).toThrow(
      ReportsGroupRequestError,
    );
    const odd = reportsGroupCard({
      ...LINKED,
      language: "fr",
      broken_reason: "flood",
      last_post: { at: "x", topic: "SERVER" },
      joined: [{ name: "Rithy" }],
    });
    expect([
      odd.language,
      odd.broken_reason,
      odd.last_post,
      odd.joined,
    ]).toEqual(["en", null, null, []]);
    vi.spyOn(document, "cookie", "get").mockReturnValue("");
    await expect(reportsGroupApi.forget("p", 1)).rejects.toBeInstanceOf(
      ReportsGroupRequestError,
    );
  });
});
