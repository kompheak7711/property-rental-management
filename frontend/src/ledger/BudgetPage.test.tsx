import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  Budget,
  BudgetApi,
  BudgetLine,
  BudgetSheet,
} from "./budgetClient";
import { BudgetPage, type BudgetPageProps } from "./BudgetPage";
import { LedgerError } from "./ledgerClient";

afterEach(() => {
  cleanup();
});

const ACCOUNTANT_ID = "actor-accountant";
const OWNER_ID = "actor-owner";

const RENT = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((month) => ({
  account_code: "4010",
  month_no: month,
  amount_cents: 300_000,
}));

const REPAIRS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((month) => ({
  account_code: "6050",
  month_no: month,
  amount_cents: 20_000,
}));

const WAITING: Budget = {
  id: "b-2",
  version: 2,
  status: "DRAFT",
  created_by: ACCOUNTANT_ID,
  created_by_name: "Sok Chenda",
  created_at: "2026-11-02T08:40:00+00:00",
  approved_by_name: null,
  approved_at: null,
  decision_note: null,
  own_note: null,
  lines: [...RENT, ...REPAIRS],
};

const SHEET: BudgetSheet = {
  today: "2026-11-04",
  years: [
    { fiscal_year: 2026, status: "OPEN" },
    { fiscal_year: 2027, status: "OPEN" },
  ],
  year: 2027,
  accounts: [
    {
      code: "4010",
      name_en: "Rent income",
      name_km: null,
      account_type: "INCOME",
    },
    {
      code: "6050",
      name_en: "Repairs and maintenance",
      name_km: null,
      account_type: "EXPENSE",
    },
    {
      code: "6010",
      name_en: "Electricity bill (EDC)",
      name_km: null,
      account_type: "EXPENSE",
    },
  ],
  budgets: [WAITING],
  earlier_lines: [],
};

function fakeApi(extra: Partial<BudgetApi> = {}): BudgetApi {
  return {
    read: vi.fn(() => Promise.resolve(SHEET)),
    send: vi.fn(() => Promise.resolve()),
    decide: vi.fn(() => Promise.resolve()),
    ...extra,
  };
}

const OWNER = new Set([
  "ledger.read",
  "ledger.budgets.prepare",
  "ledger.budgets.approve",
]);
const ACCOUNTANT = new Set(["ledger.read", "ledger.budgets.prepare"]);

function show(
  api: BudgetApi,
  capabilities: ReadonlySet<string>,
  actorId: string,
) {
  render(
    <BudgetPage
      active
      actorId={actorId}
      api={api}
      capabilities={capabilities}
      language="en"
      propertyId="prop-1"
    />,
  );
}

// T30 (UX-45): the owner's words of 17/12/2026, character for character, and the old sentence.
const NOT_SENT = {
  en: "These amounts are only on this screen. They are not saved until you send the budget. If you reload, close the app or sign out first, they are lost.",
  km: "ចំនួនទាំងនេះនៅតែលើអេក្រង់នេះប៉ុណ្ណោះ។ វាមិនទាន់បានរក្សាទុកទេ រហូតដល់អ្នកផ្ញើថវិកា។ ប្រសិនបើអ្នកផ្ទុកទំព័រឡើងវិញ បិទកម្មវិធី ឬចាកចេញពីគណនីមុននោះ ចំនួនទាំងនេះនឹងបាត់។",
} as const;
const USE_AMOUNTS = {
  en: "Use these amounts",
  km: "ប្រើចំនួនទាំងនេះ",
} as const;
const OLD_SAVED = {
  en: "Budget amounts saved.",
  km: "បានរក្សាទុកចំនួនថវិកា។",
} as const;
/** The red message after a send with no clear answer (DL-395), and after a refused one. */
const NOT_KNOWN =
  "The app did not get a clear answer, so it is not known if this was saved. Reload the page and check before you try again.";
const REFUSED = "This could not be completed: Refused.";
const WAITS = "A budget for 2027 is already waiting for approval.";
const REASON = `This could not be completed: ${WAITS}`;
const NOT_SAVED = "This was not saved. Try again.";
const NEVER_LEFT = new LedgerError(null, null, null, false);

/** A budget that can be edited: nothing is sent yet, and it starts with last year's $200.00 a
 * month for account 6050. */
const NEW_BUDGET: BudgetSheet = {
  ...SHEET,
  budgets: [],
  earlier_lines: REPAIRS,
};

/** Account 6050 with `cents` in December and $200.00 in the other months. */
function repairs(cents: number): BudgetLine[] {
  return REPAIRS.map((line) =>
    line.month_no === 12 ? { ...line, amount_cents: cents } : line,
  );
}

/** The page as the Accountant has it, with other properties when a test gives them. */
function accountantPage(api: BudgetApi, props: Partial<BudgetPageProps> = {}) {
  return (
    <BudgetPage
      active
      actorId={ACCOUNTANT_ID}
      api={api}
      capabilities={ACCOUNTANT}
      language="en"
      propertyId="prop-1"
      {...props}
    />
  );
}

/** Reload or close the tab: does the app make the browser ask first? */
function reloadAsks(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function openAccount(code: string): HTMLElement {
  fireEvent.click(
    screen.getByRole("button", { name: new RegExp(`^${code} ·`) }),
  );
  return screen.getByRole("dialog");
}

/** The button that puts the amounts on the page, found by its place and not by its name. */
function lastButton(dialog: HTMLElement): HTMLElement {
  const button = within(dialog).getAllByRole("button").at(-1);
  if (button === undefined) throw new Error("the dialog has no button");
  return button;
}

/** Types December of one account and presses the dialog's last button. */
function putDecember(code: string, amount: string) {
  const dialog = openAccount(code);
  fireEvent.change(within(dialog).getByLabelText("December"), {
    target: { value: amount },
  });
  fireEvent.click(lastButton(dialog));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
}

/** December of one account, as the table shows it. */
function december(code: string): string {
  const row = screen.getByRole("row", { name: new RegExp(`^${code} ·`) });
  return within(row).getAllByRole("cell")[11]?.textContent ?? "no cell";
}

describe("Budget", () => {
  it("TEST-FE-1203 shows a waiting budget by month with totals and lets the Owner approve it", async () => {
    const api = fakeApi();
    show(api, OWNER, OWNER_ID);
    expect(
      await screen.findByRole("heading", { name: "Budget 2027" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Pending approval")).toBeInTheDocument();
    expect(screen.getByText(/^Prepared by Sok Chenda/)).toBeInTheDocument();
    const income = screen.getByRole("row", { name: /^Total income/ });
    expect(within(income).getByText("$36,000.00")).toBeInTheDocument();
    const profit = screen.getByRole("row", { name: /^Profit/ });
    expect(within(profit).getAllByText("$2,800.00")).toHaveLength(12);
    expect(within(profit).getByText("$33,600.00")).toBeInTheDocument();
    expect(screen.queryByText(/6010/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve budget" }));
    expect(
      await screen.findByText("Budget 2027 approved."),
    ).toBeInTheDocument();
    expect(api.decide).toHaveBeenCalledWith("prop-1", "b-2", true, null);
  });

  it("TEST-FE-1204 sends a budget back with a reason", async () => {
    const api = fakeApi();
    show(api, OWNER, OWNER_ID);
    fireEvent.click(await screen.findByRole("button", { name: "Send back" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send back" }));
    expect(
      await within(dialog).findByText("Enter a reason."),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "Repairs look low" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send back" }));
    expect(
      await screen.findByText("Budget 2027 sent back."),
    ).toBeInTheDocument();
    expect(api.decide).toHaveBeenCalledWith(
      "prop-1",
      "b-2",
      false,
      "Repairs look low",
    );
  });

  it("TEST-FE-1205 tells the sender someone else must approve", async () => {
    show(fakeApi(), OWNER, ACCOUNTANT_ID);
    expect(
      await screen.findByText(
        "You sent this budget. Someone else must approve it.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Approve budget" }),
    ).not.toBeInTheDocument();
  });

  it("TEST-FE-1206 lets the Accountant type a sent-back budget again and send it", async () => {
    const back: BudgetSheet = {
      ...SHEET,
      budgets: [
        {
          ...WAITING,
          status: "REPLACED",
          approved_by_name: "Kompheak",
          approved_at: "2026-11-03T02:00:00+00:00",
          decision_note: "Repairs look low",
        },
      ],
    };
    const api = fakeApi({ read: vi.fn(() => Promise.resolve(back)) });
    show(api, ACCOUNTANT, ACCOUNTANT_ID);
    expect(
      await screen.findByText("Sent back by Kompheak: Repairs look low"),
    ).toBeInTheDocument();
    expect(screen.getByText("Draft")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "6050 · Repairs and maintenance" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Same amount every month"), {
      target: { value: "300" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Fill all months" }),
    );
    expect(within(dialog).getByLabelText("December")).toHaveValue("300");
    fireEvent.click(
      within(dialog).getByRole("button", { name: USE_AMOUNTS.en }),
    );
    expect(await screen.findByText(NOT_SENT.en)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send to the Owner" }));
    expect(
      await screen.findByText("Budget 2027 sent to the Owner."),
    ).toBeInTheDocument();
    const sent = vi.mocked(api.send).mock.calls[0];
    expect(sent?.[1]).toBe(2027);
    expect(sent?.[2]).toHaveLength(24);
    expect(sent?.[2]).toContainEqual({
      account_code: "6050",
      month_no: 12,
      amount_cents: 30_000,
    });
    expect(sent?.[3]).toBeNull();
  });

  it("TEST-FE-1207 asks the Owner for a note on their own budget and shows it approved and locked", async () => {
    const empty: BudgetSheet = {
      ...SHEET,
      budgets: [],
      earlier_lines: RENT,
    };
    const approved: BudgetSheet = {
      ...SHEET,
      budgets: [
        {
          ...WAITING,
          status: "APPROVED",
          created_by: OWNER_ID,
          created_by_name: "Kompheak",
          approved_by_name: "Kompheak",
          approved_at: "2026-11-04T02:00:00+00:00",
          own_note: "My plan",
          lines: RENT,
        },
      ],
    };
    const read = vi
      .fn<BudgetApi["read"]>()
      .mockResolvedValueOnce(empty)
      .mockResolvedValue(approved);
    const api = fakeApi({ read });
    show(api, OWNER, OWNER_ID);
    fireEvent.click(
      await screen.findByRole("button", { name: "Send to the Owner" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Your own budget is approved at once. Add a note for the record.",
    );
    fireEvent.change(within(dialog).getByLabelText(/^Note/), {
      target: { value: "My plan" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send to the Owner" }),
    );
    expect(
      await screen.findByText("Budget 2027 approved."),
    ).toBeInTheDocument();
    expect(api.send).toHaveBeenCalledWith("prop-1", 2027, RENT, "My plan");
    expect(
      await screen.findByText("An approved budget is locked."),
    ).toBeInTheDocument();
    expect(screen.getByText("Approved")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Send to the Owner" }),
    ).not.toBeInTheDocument();
  });

  it("TEST-FE-1208 switches the year", async () => {
    const api = fakeApi();
    show(api, ACCOUNTANT, ACCOUNTANT_ID);
    fireEvent.click(await screen.findByRole("button", { name: "2026" }));
    expect(api.read).toHaveBeenLastCalledWith("prop-1", 2026);
  });

  it("TEST-FE-2861 says after the dialog of one account that the amounts are not sent, and reload asks until they are sent or put back", async () => {
    const problems: string[] = [];
    const quoted = (texts: readonly string[]) =>
      texts.length === 0
        ? "nothing"
        : texts.map((text) => `"${text}"`).join(" and ");
    const asks = (moment: string, want: boolean) => {
      const found = reloadAsks();
      if (found !== want)
        problems.push(
          `${moment}, reload: the app asks = ${String(found)}, want ${String(want)}`,
        );
    };
    /** The sentence on the page now, old or new, the red message, and the question of a reload. */
    const now = (
      moment: string,
      says: string | null,
      ask: boolean,
      red: string | null = null,
    ) => {
      const found = [
        ...Object.values(NOT_SENT),
        ...Object.values(OLD_SAVED),
      ].filter((text) => screen.queryAllByText(text).length > 0);
      const right = says === null ? [] : [says];
      if (quoted(found) !== quoted(right))
        problems.push(
          `${moment} the page says ${quoted(found)}, want ${quoted(right)}`,
        );
      const alerts = screen
        .queryAllByRole("alert")
        .map((alert) => alert.textContent);
      const rightAlerts = red === null ? [] : [red];
      if (quoted(alerts) !== quoted(rightAlerts))
        problems.push(
          `${moment} the red message is ${quoted(alerts)}, want ${quoted(rightAlerts)}`,
        );
      asks(moment, ask);
    };
    const button = (language: "en" | "km", dialog: HTMLElement) => {
      const name = lastButton(dialog).textContent;
      if (name !== USE_AMOUNTS[language])
        problems.push(
          `the last button of the dialog is "${name}", want "${USE_AMOUNTS[language]}"`,
        );
    };

    let sheet = NEW_BUDGET;
    const api = fakeApi({
      read: vi.fn((_: string, year: number | null) =>
        Promise.resolve(year === 2026 ? { ...NEW_BUDGET, year } : sheet),
      ),
    });
    const heading = (year: number) =>
      screen.findByRole("heading", { name: `Budget ${String(year)}` });
    const { rerender } = render(accountantPage(api));
    /** Another page of the app and back: Budget reads itself again. */
    const leaveAndComeBack = async (
      again: (page: ReturnType<typeof accountantPage>) => void,
      from: BudgetApi,
    ) => {
      again(accountantPage(from, { active: false }));
      await act(async () => {
        again(accountantPage(from));
        await Promise.resolve();
      });
    };

    await heading(2027);
    now("before any Save", null, false);

    const dialog = openAccount("6050");
    button("en", dialog);
    fireEvent.change(within(dialog).getByLabelText("December"), {
      target: { value: "300" },
    });
    now("with the dialog open and typed in", null, false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    now("after Cancel in the dialog", null, false);

    putDecember("6050", "200");
    now("after a Save that changed nothing", null, false);

    putDecember("6050", "300");
    now("after Save for one account", NOT_SENT.en, true);
    const notice = screen.queryByText(NOT_SENT.en)?.closest(".ui-notice");
    if (
      notice !== undefined &&
      (notice?.classList.contains("warn") !== true ||
        notice.querySelector("svg") === null)
    )
      problems.push("the new sentence is not a warning notice with an icon");

    rerender(accountantPage(api, { language: "km" }));
    now("after Save for one account in Khmer", NOT_SENT.km, true);
    const khmer = openAccount("6050");
    button("km", khmer);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    rerender(accountantPage(api, { active: false }));
    asks("with another page of the app open", true);
    await leaveAndComeBack(rerender, api);
    now("back on Budget", NOT_SENT.en, true);

    // The amounts of 2027 are still not sent while 2026 shows.
    fireEvent.click(screen.getByRole("button", { name: "2026" }));
    await heading(2026);
    now("with another year shown", null, true);
    fireEvent.click(screen.getByRole("button", { name: "2027" }));
    await heading(2027);
    now("back on the year with the amounts", NOT_SENT.en, true);

    putDecember("6050", "200");
    now("after the amounts are put back", null, false);

    putDecember("6050", "300");
    vi.mocked(api.send).mockRejectedValueOnce(
      new LedgerError(422, "Refused.", "LEDGER_MONEY_REFUSED"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Send to the Owner" }));
    await screen.findByRole("alert");
    now("after a refused send", NOT_SENT.en, true, REFUSED);

    /** Presses Send, gets `error`, and waits until the button is on again. */
    const sendAndGet = async (error: Error) => {
      vi.mocked(api.send).mockRejectedValueOnce(error);
      const send = screen.getByRole("button", { name: "Send to the Owner" });
      fireEvent.click(send);
      await waitFor(() => {
        expect(send).toBeEnabled();
      });
    };
    await sendAndGet(NEVER_LEFT);
    now("after a send that never left", NOT_SENT.en, true, NOT_SAVED);

    // A send with no clear answer: "not saved" never shows for amounts that may be saved. Only the
    // red message does, until an amount is changed or the page is read again.
    const sendWithNoAnswer = () => sendAndGet(new Error("no answer"));
    await sendWithNoAnswer();
    now("after a send with no clear answer", null, true, NOT_KNOWN);

    // The changed amount was in no send. What the first send did is still not known.
    putDecember("6050", "350");
    now("after it, with a changed amount", NOT_SENT.en, true, NOT_KNOWN);

    await sendWithNoAnswer();
    now("after a second send with no clear answer", null, true, NOT_KNOWN);

    // The first send is remembered too: it may be the one that was stored.
    putDecember("6050", "300");
    now("with the amounts of the first send again", null, true, NOT_KNOWN);
    putDecember("6050", "350");

    // It was not stored. The account that is new in this read shows that the page has it.
    const notStored: BudgetSheet = {
      ...NEW_BUDGET,
      accounts: [
        ...NEW_BUDGET.accounts,
        {
          code: "6020",
          name_en: "Water bill",
          name_km: null,
          account_type: "EXPENSE",
        },
      ],
    };
    sheet = notStored;
    await leaveAndComeBack(rerender, api);
    await screen.findByRole("button", { name: "6020 · Water bill" });
    now(
      "after a read that does not show the amounts on the server",
      NOT_SENT.en,
      true,
    );

    await sendWithNoAnswer();
    now("after a third send with no clear answer", null, true, NOT_KNOWN);

    // That send was stored after all: the server shows the same amounts.
    sheet = { ...SHEET, budgets: [{ ...WAITING, lines: repairs(35_000) }] };
    await leaveAndComeBack(rerender, api);
    await screen.findByText(/^You sent this budget\./);
    now("after a read that shows the amounts on the server", null, false);

    // $300.00 gets no clear answer, and the next send is refused or never leaves. The first one may
    // be saved, so the page still remembers it, until a read of this year answers.
    const refusals: readonly [string, LedgerError, string][] = [
      ["refused (409, a reason)", new LedgerError(409, WAITS), REASON],
      ["refused (422, a reason)", new LedgerError(422, WAITS), REASON],
      ["refused (422, no reason)", new LedgerError(422), NOT_KNOWN],
      ["refused (403)", new LedgerError(403, "Forbidden."), NOT_KNOWN],
      ["that never left", NEVER_LEFT, NOT_KNOWN],
    ];
    for (const [kind, error, red] of refusals)
      for (const changed of [false, true]) {
        cleanup();
        sheet = NEW_BUDGET;
        const page = render(accountantPage(api));
        await heading(2027);
        const moment = `no clear answer, then a send ${kind} with ${changed ? "a changed amount" : "the same amounts"}`;
        for (const stored of [false, true]) {
          putDecember("6050", "300");
          await sendWithNoAnswer();
          if (changed) putDecember("6050", "350");
          await sendAndGet(error);
          if (!stored) {
            now(`${moment}:`, changed ? NOT_SENT.en : null, true, red);
            if (changed) {
              putDecember("6050", "300");
              now(`${moment}, and changed back:`, null, true, red);
            }
          }
          sheet = stored
            ? { ...SHEET, budgets: [{ ...WAITING, lines: repairs(30_000) }] }
            : notStored;
          await leaveAndComeBack(page.rerender, api);
          if (stored) {
            await screen.findByText(/^You sent this budget\./);
            now(`${moment}, and a read that shows $300.00:`, null, changed);
          } else {
            await screen.findByRole("button", { name: "6020 · Water bill" });
            now(
              `${moment}, and a read without the amounts:`,
              NOT_SENT.en,
              true,
            );
          }
        }
      }

    // Reads that cannot tell what became of the send: it stays remembered.
    cleanup();
    sheet = NEW_BUDGET;
    const unsure = render(accountantPage(api));
    await heading(2027);
    putDecember("6050", "300");
    let early: (value: BudgetSheet) => void = () => undefined;
    vi.mocked(api.read).mockReturnValueOnce(
      new Promise((resolve) => {
        early = resolve;
      }),
    );
    await leaveAndComeBack(unsure.rerender, api);
    await sendWithNoAnswer();
    early(notStored);
    await screen.findByRole("button", { name: "6020 · Water bill" });
    now("after a read that began before the send", null, true, NOT_KNOWN);

    // With another year shown, the red message is what shows that the page remembers it.
    fireEvent.click(screen.getByRole("button", { name: "2026" }));
    await heading(2026);
    now("after a read of another year", null, true, NOT_KNOWN);
    fireEvent.click(screen.getByRole("button", { name: "2027" }));
    await heading(2027);

    // After a read that failed the page shows no amounts, but the red message stays (T31).
    await sendWithNoAnswer();
    vi.mocked(api.read).mockRejectedValueOnce(new Error("no read"));
    await leaveAndComeBack(unsure.rerender, api);
    const again = await screen.findByRole("button", { name: "Try again" });
    now("after a read that failed", null, true, NOT_KNOWN);
    fireEvent.click(again);
    await heading(2027);
    now("after Try again, without the amounts", NOT_SENT.en, true);

    // A send that went through: the question is off before the page is read again.
    cleanup();
    const sent = fakeApi({
      read: vi
        .fn<BudgetApi["read"]>()
        .mockResolvedValueOnce(NEW_BUDGET)
        .mockReturnValue(new Promise(() => undefined)),
    });
    render(accountantPage(sent));
    await heading(2027);
    putDecember("6050", "300");
    fireEvent.click(screen.getByRole("button", { name: "Send to the Owner" }));
    await screen.findByText("Budget 2027 sent to the Owner.");
    expect(sent.read).toHaveBeenCalledTimes(2);
    now("after a send that went through", null, false);

    // Another account, put on the page while the send is running, is not in it.
    cleanup();
    let answer: () => void = () => undefined;
    const slow = fakeApi({
      read: vi
        .fn<BudgetApi["read"]>()
        .mockResolvedValueOnce(NEW_BUDGET)
        .mockReturnValue(new Promise(() => undefined)),
      send: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            answer = resolve;
          }),
      ),
    });
    render(accountantPage(slow));
    await heading(2027);
    putDecember("6050", "300");
    fireEvent.click(screen.getByRole("button", { name: "Send to the Owner" }));
    putDecember("6010", "50");
    answer();
    await screen.findByText("Budget 2027 sent to the Owner.");
    asks("with an account saved while the send was running", true);

    // The year is approved or closed by somebody else: the amounts can no longer be sent.
    const ends: readonly [string, string, BudgetSheet][] = [
      [
        "after the year is approved",
        "An approved budget is locked.",
        { ...SHEET, budgets: [{ ...WAITING, status: "APPROVED" }] },
      ],
      [
        "after the year is closed",
        "The year 2027 is closed.",
        { ...NEW_BUDGET, years: [{ fiscal_year: 2027, status: "CLOSED" }] },
      ],
    ];
    for (const [moment, words, next] of ends) {
      cleanup();
      const other = fakeApi({
        read: vi
          .fn<BudgetApi["read"]>()
          .mockResolvedValueOnce(NEW_BUDGET)
          .mockResolvedValue(next),
      });
      const shown = render(accountantPage(other));
      await heading(2027);
      putDecember("6050", "300");
      await leaveAndComeBack(shown.rerender, other);
      await screen.findByText(words);
      now(moment, null, false);
    }

    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("TEST-FE-2865 keeps typed amounts by Property, and a sent copy does not hide a newer budget", async () => {
    const problems: string[] = [];
    const shows = (where: string, want: string) => {
      const found = december("6050");
      if (found !== want)
        problems.push(
          `${where}, account 6050, December: ${found}, want ${want}`,
        );
    };
    const sentBack = (
      id: string,
      version: number,
      cents: number,
      note: string,
    ): Budget => ({
      ...WAITING,
      id,
      version,
      status: "REPLACED",
      approved_by_name: "Owner",
      approved_at: "2026-11-03T02:00:00+00:00",
      decision_note: note,
      lines: repairs(cents),
    });

    let first = NEW_BUDGET;
    const second: BudgetSheet = {
      ...SHEET,
      budgets: [sentBack("p2-1", 1, 20_000, "The budget of Property 2")],
    };
    const api = fakeApi({
      read: vi.fn((propertyId: string) =>
        Promise.resolve(propertyId === "prop-2" ? second : first),
      ),
    });
    const { rerender } = render(accountantPage(api));
    await screen.findByRole("heading", { name: "Budget 2027" });
    putDecember("6050", "300");
    shows("Property 1, typed", "$300.00");

    // The amounts typed for Property 1 do not show for Property 2, and are not sent there.
    rerender(accountantPage(api, { propertyId: "prop-2" }));
    await screen.findByText(/The budget of Property 2$/);
    shows("Property 2", "$200.00");
    fireEvent.click(screen.getByRole("button", { name: "Send to the Owner" }));
    await screen.findByText("Budget 2027 sent to the Owner.");
    const other = vi.mocked(api.send).mock.calls[0];
    expect(other?.[0]).toBe("prop-2");
    const sentCents = other?.[2].find(
      (line) => line.account_code === "6050" && line.month_no === 12,
    )?.amount_cents;
    if (sentCents !== 20_000)
      problems.push(
        `sent for Property 2, account 6050, December: ${String(sentCents)} cents, want 20000`,
      );

    // Property 1 still has its own.
    rerender(accountantPage(api));
    await act(async () => {
      await Promise.resolve();
    });
    shows("Property 1 again", "$300.00");

    // Sent, then sent back; then another person's newer budget is sent back too.
    fireEvent.click(screen.getByRole("button", { name: "Send to the Owner" }));
    await vi.waitFor(() => {
      expect(api.send).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      await Promise.resolve();
    });
    first = {
      ...SHEET,
      budgets: [
        {
          ...sentBack("p1-2", 2, 25_000, "The newer budget"),
          created_by: "actor-other",
          created_by_name: "Chan Dara",
        },
        sentBack("p1-1", 1, 30_000, "The first budget"),
      ],
    };
    rerender(accountantPage(api, { active: false }));
    rerender(accountantPage(api));
    await screen.findByText(/The newer budget$/);
    shows("Property 1, a newer budget sent back", "$250.00");

    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("TEST-FE-2867 keeps the saved message, or that it is not known, when the read after it fails, only for its own Property and year", async () => {
    const READ_FAILED = "This list could not be loaded. Try again.";
    const LOADING = "Loading…";
    const SENT = "Budget 2027 sent to the Owner.";
    const problems: string[] = [];

    /** What the page must show: the green message, the red one, and under them the notice of the
     * read. What is left out must not show. */
    interface Shows {
      saved?: string;
      red?: string;
      notice?: string;
    }
    const look = (moment: string, { saved, red, notice }: Shows) => {
      const parts = [
        ["saved message", ".ui-notice.ok p", saved],
        ["red message", '[role="alert"]', red],
      ] as const;
      const waiting = [READ_FAILED, LOADING].flatMap((text) =>
        screen.queryAllByText(text),
      );
      const compare = (
        name: string,
        elements: readonly Element[],
        want = "none",
      ) => {
        const found =
          elements.map((element) => element.textContent).join(" and ") ||
          "none";
        if (found !== want)
          problems.push(`${moment}: the ${name} is "${found}", want "${want}"`);
      };
      for (const [name, selector, want] of parts) {
        const elements = [...document.querySelectorAll(selector)];
        compare(name, elements, want);
        for (const element of elements)
          for (const under of waiting)
            if (
              (element.compareDocumentPosition(under) &
                Node.DOCUMENT_POSITION_FOLLOWING) ===
              0
            )
              problems.push(
                `${moment}: the ${name} is under "${under.textContent}", want it above`,
              );
      }
      compare("notice of the read", waiting, notice);
    };

    /** Does `work` and waits until the answers it asked for are on the page. */
    const settle = async (work: () => void) => {
      work();
      await act(async () => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      });
    };
    const click = (name: string) => {
      fireEvent.click(screen.getByRole("button", { name }));
    };
    const giveReason = (label: RegExp, button: string) => {
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText(label), {
        target: { value: "Made-up words" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: button }));
    };

    let sheet = NEW_BUDGET;
    let readFails = false;
    const api = fakeApi({
      read: vi.fn((_: string, year: number | null) =>
        readFails
          ? Promise.reject(new Error("no read"))
          : Promise.resolve({ ...sheet, year: year ?? 2027 }),
      ),
    });
    const open = async (
      start: BudgetSheet,
      who: Partial<BudgetPageProps> = {},
    ) => {
      cleanup();
      sheet = start;
      readFails = false;
      const { rerender } = render(accountantPage(api, who));
      await settle(() => undefined);
      return (props: Partial<BudgetPageProps>) => {
        rerender(accountantPage(api, { ...who, ...props }));
      };
    };
    /** Try again, with what shows while it runs and after it. */
    const tryAgain = async (
      moment: string,
      fails: boolean,
      running: Shows,
      after: Shows,
    ) => {
      readFails = fails;
      click("Try again");
      look(
        `${moment}, while a Try again that ${fails ? "fails" : "works"} runs`,
        { ...running, notice: LOADING },
      );
      await settle(() => undefined);
      look(
        `${moment}, after Try again ${fails ? "failed too" : "worked"}`,
        after,
      );
    };

    const owner = { capabilities: OWNER, actorId: OWNER_ID };
    const decided = (status: Budget["status"]): BudgetSheet => ({
      ...SHEET,
      budgets: [{ ...WAITING, status, decision_note: "Made-up words" }],
    });
    const send = () => {
      click("Send to the Owner");
    };
    const approve = () => {
      click("Approve budget");
    };
    const sendBack = () => {
      click("Send back");
      giveReason(/^Reason/, "Send back");
    };

    // The four saves that work, each with a read after it that fails.
    const saves: readonly {
      name: string;
      who: Partial<BudgetPageProps>;
      before: BudgetSheet;
      press: () => void;
      after: BudgetSheet;
      saved: string;
    }[] = [
      {
        name: "Send by the Accountant",
        who: {},
        before: NEW_BUDGET,
        press: send,
        after: SHEET,
        saved: SENT,
      },
      {
        name: "Send of the Owner's own budget",
        who: owner,
        before: NEW_BUDGET,
        press: () => {
          send();
          giveReason(/^Note/, "Send to the Owner");
        },
        after: decided("APPROVED"),
        saved: "Budget 2027 approved.",
      },
      {
        name: "Approve",
        who: owner,
        before: SHEET,
        press: approve,
        after: decided("APPROVED"),
        saved: "Budget 2027 approved.",
      },
      {
        name: "Send back",
        who: owner,
        before: SHEET,
        press: sendBack,
        after: decided("REPLACED"),
        saved: "Budget 2027 sent back.",
      },
    ];
    for (const { name, who, before, press, after, saved } of saves) {
      await open(before, who);
      readFails = true;
      await settle(press);
      const failed = { saved, notice: READ_FAILED };
      look(`${name}, the read after it failed`, failed);
      await tryAgain(name, true, { saved }, failed);
      sheet = after;
      await tryAgain(name, false, { saved }, { saved });
    }

    // The three saves with no clear answer. Another page of the app and back: the read fails.
    const notKnown: readonly {
      name: string;
      who: Partial<BudgetPageProps>;
      before: BudgetSheet;
      press: () => void;
      /** After a read that works: the red message of a send goes, that of a decision stays. */
      after: Shows;
    }[] = [
      { name: "Send", who: {}, before: NEW_BUDGET, press: send, after: {} },
      {
        name: "Approve",
        who: owner,
        before: SHEET,
        press: approve,
        after: { red: NOT_KNOWN },
      },
      {
        name: "Send back",
        who: owner,
        before: SHEET,
        press: sendBack,
        after: { red: NOT_KNOWN },
      },
    ];
    const noAnswer = async (press: () => void) => {
      vi.mocked(api.send).mockRejectedValueOnce(new Error("no answer"));
      vi.mocked(api.decide).mockRejectedValueOnce(new Error("no answer"));
      await settle(press);
      vi.mocked(api.send).mockReset().mockResolvedValue();
      vi.mocked(api.decide).mockReset().mockResolvedValue();
      // The dialog of Send back stays open after it.
      if (screen.queryByRole("dialog") !== null) click("Cancel");
    };
    for (const { name, who, before, press, after } of notKnown) {
      const moment = `${name} with no clear answer`;
      const show = await open(before, who);
      await noAnswer(press);
      look(moment, { red: NOT_KNOWN });
      show({ active: false });
      readFails = true;
      await settle(() => {
        show({ active: true });
      });
      const failed = { red: NOT_KNOWN, notice: READ_FAILED };
      look(`${moment}, then a read that failed`, failed);
      await tryAgain(moment, true, { red: NOT_KNOWN }, failed);
      await tryAgain(moment, false, { red: NOT_KNOWN }, after);

      // The failed read of another year, or of another Property, has no message of this one.
      await open(before, who);
      await noAnswer(press);
      readFails = true;
      await settle(() => {
        click("2026");
      });
      look(`${moment}, then a failed read of 2026`, { notice: READ_FAILED });

      const move = await open(before, who);
      await noAnswer(press);
      readFails = true;
      await settle(() => {
        move({ propertyId: "prop-2" });
      });
      look(`${moment}, then a failed read of another Property`, {
        notice: READ_FAILED,
      });
    }

    // The same two for a send that went through. Its message does not come after the read works.
    await open(NEW_BUDGET);
    await settle(send);
    look("Send that worked", { saved: SENT });
    readFails = true;
    await settle(() => {
      click("2026");
    });
    const year = "Send that worked, then 2026";
    look(`${year}, the read failed`, { notice: READ_FAILED });
    await tryAgain(year, false, {}, {});
    await settle(() => {
      click("2027");
    });
    look(`${year}, and back on 2027`, {});

    const move = await open(NEW_BUDGET);
    await settle(send);
    readFails = true;
    await settle(() => {
      move({ propertyId: "prop-2" });
    });
    const property = "Send that worked, then another Property";
    look(`${property}, the read failed`, { notice: READ_FAILED });
    await tryAgain(property, false, {}, {});

    // 2027 is not known, and then a send of 2026 is refused: each year has its own red message.
    const show = await open(NEW_BUDGET);
    await noAnswer(send);
    await settle(() => {
      click("2026");
    });
    const waits2026 = "A budget for 2026 is already waiting for approval.";
    const reason2026 = `This could not be completed: ${waits2026}`;
    vi.mocked(api.send).mockRejectedValueOnce(new LedgerError(422, waits2026));
    await settle(send);
    const refused = "2027 not known, then 2026 refused";
    look(refused, { red: reason2026 });
    show({ active: false });
    readFails = true;
    await settle(() => {
      show({ active: true });
    });
    look(`${refused}, a failed read of 2026`, {
      red: reason2026,
      notice: READ_FAILED,
    });
    await tryAgain(refused, false, { red: reason2026 }, { red: reason2026 });
    readFails = true;
    await settle(() => {
      click("2027");
    });
    look(`${refused}, a failed read of 2027`, {
      red: NOT_KNOWN,
      notice: READ_FAILED,
    });

    // A send of 2027 that ends while 2026 shows: its message is for 2027 only.
    await open(NEW_BUDGET);
    let end: () => void = () => undefined;
    vi.mocked(api.send).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        end = resolve;
      }),
    );
    await settle(send);
    await settle(() => {
      click("2026");
    });
    await settle(() => {
      end();
    });
    const late = "Send of 2027 that ended on the page of 2026";
    look(late, {});
    readFails = true;
    await settle(() => {
      click("2027");
    });
    look(`${late}, then a failed read of 2027`, {
      saved: SENT,
      notice: READ_FAILED,
    });
    await tryAgain(late, false, { saved: SENT }, { saved: SENT });

    expect(problems, problems.join("\n")).toEqual([]);
  });
});
