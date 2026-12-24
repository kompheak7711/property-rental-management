import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { ErrorSummaries } from "../shell/errorSummary";
import { useFocusAfterRefusedForm } from "../shell/focusRefused";
import { confirmNotSent } from "../shell/leaveGuard";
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
/** A refusal after a send with no clear answer: both sentences, as T49 (T51). */
const BOTH = `${NOT_KNOWN} ${REASON}`;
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
          approved_by_name: "Kongkear",
          approved_at: "2026-11-03T02:00:00+00:00",
          decision_note: "Repairs look low",
        },
      ],
    };
    const api = fakeApi({ read: vi.fn(() => Promise.resolve(back)) });
    show(api, ACCOUNTANT, ACCOUNTANT_ID);
    expect(
      await screen.findByText("Sent back by Kongkear: Repairs look low"),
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
          created_by_name: "Kongkear",
          approved_by_name: "Kongkear",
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
      await screen.findByRole("button", { name: "Save and approve" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Your own budget is approved at once. Add a note for the record.",
    );
    fireEvent.change(within(dialog).getByLabelText(/^Note/), {
      target: { value: "My plan" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save and approve" }),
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
      screen.queryByRole("button", { name: "Save and approve" }),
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
    /** T51: the page reads itself again after a send with no clear answer or one refused as a
     * conflict. While this is true such a read gets no answer, so the state before it can be seen. */
    let holdReads = false;
    const api = fakeApi({
      read: vi.fn((_: string, year: number | null) =>
        holdReads
          ? new Promise<BudgetSheet>(() => undefined)
          : Promise.resolve(year === 2026 ? { ...NEW_BUDGET, year } : sheet),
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
      holdReads = false;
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
    // red message does, until an amount is changed or the page is read again. The read the page
    // makes by itself after it gets no answer here.
    const sendWithNoAnswer = () => {
      holdReads = true;
      return sendAndGet(new Error("no answer"));
    };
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
    // be saved, so the page still remembers it, until a read of this year answers: "not known"
    // first, then the reason (T51, as T49). The refusal's own words stay after that read, until the
    // next press.
    const NO_RIGHT = "You do not have permission to do this.";
    const refusals: readonly [string, LedgerError, string, string][] = [
      ["refused (409, a reason)", new LedgerError(409, WAITS), BOTH, REASON],
      ["refused (422, a reason)", new LedgerError(422, WAITS), BOTH, REASON],
      ["refused (422, no reason)", new LedgerError(422), NOT_KNOWN, NOT_SAVED],
      [
        "refused (403)",
        new LedgerError(403, "Forbidden."),
        NOT_KNOWN,
        NO_RIGHT,
      ],
      ["that never left", NEVER_LEFT, NOT_KNOWN, NOT_SAVED],
    ];
    for (const [kind, error, red, alone] of refusals)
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
            now(
              `${moment}, and a read that shows $300.00:`,
              null,
              changed,
              alone,
            );
          } else {
            await screen.findByRole("button", { name: "6020 · Water bill" });
            now(
              `${moment}, and a read without the amounts:`,
              NOT_SENT.en,
              true,
              alone,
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
    // Since T51 the read the page makes after the send is newer, so this early answer is not used.
    // Either way it changes nothing.
    await act(async () => {
      early(notStored);
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });
    now("after a read that began before the send", null, true, NOT_KNOWN);

    // With another year shown, the red message of 2027 does not show (T51). The question shows that
    // the page remembers it.
    holdReads = false;
    fireEvent.click(screen.getByRole("button", { name: "2026" }));
    await heading(2026);
    now("after a read of another year", null, true);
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
    /** A read that gets no answer: the sheet before it stays on the page. */
    let readHeld = false;
    const api = fakeApi({
      read: vi.fn((_: string, year: number | null) =>
        readHeld
          ? new Promise<BudgetSheet>(() => undefined)
          : readFails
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
      readHeld = false;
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
          click("Save and approve");
          giveReason(/^Note/, "Save and approve");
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
      /** The page reads itself again after it: after the send, or at Cancel of Send back (T51). */
      reads: boolean;
      /** After a read that works: the red message of a send or a decision goes (T51). */
      after: Shows;
    }[] = [
      {
        name: "Send",
        who: {},
        before: NEW_BUDGET,
        press: send,
        reads: true,
        after: {},
      },
      {
        name: "Approve",
        who: owner,
        before: SHEET,
        press: approve,
        reads: false,
        after: {},
      },
      {
        name: "Send back",
        who: owner,
        before: SHEET,
        press: sendBack,
        reads: true,
        after: {},
      },
    ];
    /** The press gets no clear answer. The read the page makes by itself after it fails, or gets no
     * answer. */
    const noAnswer = async (press: () => void, readAfter: "fails" | "held") => {
      readFails = readAfter === "fails";
      readHeld = readAfter === "held";
      vi.mocked(api.send).mockRejectedValueOnce(new Error("no answer"));
      vi.mocked(api.decide).mockRejectedValueOnce(new Error("no answer"));
      await settle(press);
      await settle(() => undefined);
      vi.mocked(api.send).mockReset().mockResolvedValue();
      vi.mocked(api.decide).mockReset().mockResolvedValue();
      // The dialog of Send back stays open after it.
      if (screen.queryByRole("dialog") !== null)
        await settle(() => {
          click("Cancel");
        });
      await settle(() => undefined);
      readFails = false;
      readHeld = false;
    };
    for (const { name, who, before, press, reads, after } of notKnown) {
      const moment = `${name} with no clear answer`;
      const show = await open(before, who);
      await noAnswer(press, "fails");
      look(
        moment,
        reads ? { red: NOT_KNOWN, notice: READ_FAILED } : { red: NOT_KNOWN },
      );
      show({ active: false });
      readFails = true;
      await settle(() => {
        show({ active: true });
      });
      const failed = { red: NOT_KNOWN, notice: READ_FAILED };
      look(`${moment}, then a read that failed`, failed);
      await tryAgain(moment, true, { red: NOT_KNOWN }, failed);
      await tryAgain(moment, false, { red: NOT_KNOWN }, after);

      // The failed read of another year, or of another Property, has no message of this one. The
      // read after the press gets no answer, so the sheet with its year buttons stays.
      await open(before, who);
      await noAnswer(press, "held");
      readFails = true;
      await settle(() => {
        click("2026");
      });
      look(`${moment}, then a failed read of 2026`, { notice: READ_FAILED });

      const move = await open(before, who);
      await noAnswer(press, "held");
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
    await noAnswer(send, "held");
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

  it("TEST-FE-2879 Budget reads itself again after a send with no clear answer, and Sign out asks a true question", async () => {
    const problems: string[] = [];
    // The Sign out question of today, and the owner's new one of 18/12/2026 (T51), character for
    // character.
    const LEAVE = {
      en: "Sign out now? The budget amounts you typed are not sent yet. If you sign out, they are lost.",
      km: "ចាកចេញឥឡូវនេះឬ? ចំនួនថវិកាដែលអ្នកបានវាយមិនទាន់បានផ្ញើទេ។ ប្រសិនបើអ្នកចាកចេញ ចំនួនទាំងនេះនឹងបាត់។",
    } as const;
    const LEAVE_UNKNOWN = {
      en: "Sign out now? It is not known yet if the budget amounts you sent were saved. If they were not saved, they are lost when you sign out.",
      km: "ចាកចេញឥឡូវនេះឬ? មិនទាន់ដឹងនៅឡើយទេថា ចំនួនថវិកាដែលអ្នកបានផ្ញើ បានរក្សាទុកឬអត់។ ប្រសិនបើមិនបានរក្សាទុកទេ ចំនួនទាំងនេះនឹងបាត់នៅពេលអ្នកចាកចេញ។",
    } as const;
    /** The number of characters (code points) and the sha256 (UTF-8) of the new question, as the
     * owner approved it: a wrong copy cannot pass. When one fails, correct the sentence, never the
     * number. */
    const LEAVE_UNKNOWN_NUMBERS = {
      en: "133 267575ddff6ed425cca9bd593bfa69e2b3666689c9795177f490c5d6c4ea7fb4",
      km: "138 978bd7c537a506f315c601581ec38003f7fefb09bcd4950803999211499bf4f0",
    } as const;
    const twoNumbers = (text: string) =>
      `${String(Array.from(text).length)} ${createHash("sha256").update(text, "utf8").digest("hex")}`;
    for (const language of ["en", "km"] as const)
      if (
        twoNumbers(LEAVE_UNKNOWN[language]) !== LEAVE_UNKNOWN_NUMBERS[language]
      )
        problems.push(
          `the test's own copy of the new Sign out question (${language}) has ${twoNumbers(LEAVE_UNKNOWN[language])}, want ${LEAVE_UNKNOWN_NUMBERS[language]}`,
        );

    const quoted = (texts: readonly string[]) =>
      texts.length === 0
        ? "nothing"
        : texts.map((text) => `"${text}"`).join(" and ");
    const check = (
      moment: string,
      what: string,
      found: string,
      want: string,
    ) => {
      if (found !== want)
        problems.push(`${moment}: ${what} ${found}, want ${want}`);
    };
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    onTestFinished(() => {
      confirm.mockRestore();
    });
    /** The questions Sign out asks now, word for word. */
    const signOutAsks = (): string[] => {
      confirm.mockClear();
      confirmNotSent();
      return confirm.mock.calls.map(([question]) => String(question));
    };
    /** The red message, the warning that the amounts are not sent, and what Sign out asks. */
    const look = (
      moment: string,
      want: { red: string | null; warns: boolean; leave: string | null },
    ) => {
      const alerts = [...document.querySelectorAll('[role="alert"]')].map(
        (alert) => alert.textContent,
      );
      check(
        moment,
        "the red message is",
        quoted(alerts),
        quoted(want.red === null ? [] : [want.red]),
      );
      const warns = Object.values(NOT_SENT).some(
        (text) => screen.queryAllByText(text).length > 0,
      );
      check(
        moment,
        "the page says that the amounts are only on this screen =",
        String(warns),
        String(want.warns),
      );
      check(
        moment,
        "Sign out asks",
        quoted(signOutAsks()),
        quoted(want.leave === null ? [] : [want.leave]),
      );
    };
    /** The red message in the open dialog. */
    const dialogRed = (moment: string, want: string) => {
      const dialog = screen.queryByRole("dialog");
      const alerts =
        dialog === null
          ? []
          : [...dialog.querySelectorAll('[role="alert"]')].map(
              (alert) => alert.textContent,
            );
      check(
        moment,
        "the red message in the dialog is",
        quoted(alerts),
        quoted([want]),
      );
    };
    const shows = (moment: string, text: string | RegExp, what: string) => {
      if (screen.queryAllByText(text).length === 0)
        problems.push(`${moment}: the page does not show ${what}`);
    };

    // The server. A read works, gets no answer until the test gives it, or fails.
    let sheet: BudgetSheet = NEW_BUDGET;
    let reads: "work" | "held" | "fail" = "work";
    let held: (() => void)[] = [];
    const readOf = (_: string, year: number | null): Promise<BudgetSheet> => {
      if (reads === "fail") return Promise.reject(new Error("no read"));
      if (reads === "work")
        return Promise.resolve({ ...sheet, year: year ?? 2027 });
      return new Promise<BudgetSheet>((resolve) => {
        held.push(() => {
          resolve({ ...sheet, year: year ?? 2027 });
        });
      });
    };
    const STORED: BudgetSheet = {
      ...SHEET,
      budgets: [{ ...WAITING, lines: repairs(30_000) }],
    };
    const decided = (status: Budget["status"]): BudgetSheet => ({
      ...SHEET,
      budgets: [{ ...WAITING, status, decision_note: "Made-up words" }],
    });
    const owner = { capabilities: OWNER, actorId: OWNER_ID };

    const tick = () =>
      act(async () => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      });
    /** Does `work` and waits until the answers it asked for, and the reads after them, are on the
     * page. */
    const settle = async (work: () => void) => {
      work();
      await tick();
      await tick();
      await tick();
    };
    let api = fakeApi();
    let props: Partial<BudgetPageProps> = {};
    let rerender: ReturnType<typeof render>["rerender"] = () => undefined;
    const open = async (
      start: BudgetSheet,
      who: Partial<BudgetPageProps> = {},
    ) => {
      cleanup();
      sheet = start;
      reads = "work";
      held = [];
      api = fakeApi({ read: vi.fn(readOf) });
      props = who;
      rerender = render(accountantPage(api, who)).rerender;
      await settle(() => undefined);
    };
    const change = (more: Partial<BudgetPageProps>) => {
      props = { ...props, ...more };
      rerender(accountantPage(api, props));
    };
    const readCount = () => vi.mocked(api.read).mock.calls.length;
    const click = (name: string) => {
      fireEvent.click(screen.getByRole("button", { name }));
    };
    const send = (answer: Error | null) => {
      if (answer !== null) vi.mocked(api.send).mockRejectedValueOnce(answer);
      return settle(() => {
        click("Send to the Owner");
      });
    };
    const noAnswer = () => new Error("no answer");

    // A. Sign out asks a true question before, while and after a send with no clear answer, and the
    // page says "only on this screen" only of amounts that are in no send.
    await open(NEW_BUDGET);
    putDecember("6050", "300");
    look("A. typed, before the send", {
      red: null,
      warns: true,
      leave: LEAVE.en,
    });
    let endSend: () => void = () => undefined;
    vi.mocked(api.send).mockReturnValueOnce(
      new Promise<void>((_resolve, reject) => {
        endSend = () => {
          reject(noAnswer());
        };
      }),
    );
    await send(null);
    look("A. while the send runs", {
      red: null,
      warns: false,
      leave: LEAVE_UNKNOWN.en,
    });
    reads = "held";
    await settle(() => {
      endSend();
    });
    look("A. after a send with no clear answer", {
      red: NOT_KNOWN,
      warns: false,
      leave: LEAVE_UNKNOWN.en,
    });
    if (!reloadAsks())
      problems.push(
        "A. after a send with no clear answer: a reload does not ask, want it to ask",
      );
    for (const language of ["km", "en"] as const) {
      change({ language });
      const moment = `A. after a send with no clear answer, in ${language === "en" ? "English" : "Khmer"}`;
      const asked = signOutAsks();
      const [only, ...more] = asked;
      check(
        moment,
        "the Sign out question as built has",
        only !== undefined && more.length === 0
          ? twoNumbers(only)
          : `${String(asked.length)} questions`,
        LEAVE_UNKNOWN_NUMBERS[language],
      );
      check(
        moment,
        "Sign out asks",
        quoted(asked),
        quoted([LEAVE_UNKNOWN[language]]),
      );
    }
    putDecember("6050", "350");
    look("A. after it, with a changed amount", {
      red: NOT_KNOWN,
      warns: true,
      leave: LEAVE.en,
    });
    putDecember("6050", "300");
    look("A. with the amounts of that send again", {
      red: NOT_KNOWN,
      warns: false,
      leave: LEAVE_UNKNOWN.en,
    });

    // B. After a send with no clear answer the page reads itself again, and shows what the server
    // has. The typed amounts stay on the page while it reads.
    for (const stored of [true, false]) {
      const moment = `B. after a send with no clear answer, the server ${stored ? "has" : "does not have"} the amounts`;
      await open(NEW_BUDGET);
      putDecember("6050", "300");
      sheet = stored ? STORED : NEW_BUDGET;
      const before = readCount();
      await send(noAnswer());
      check(moment, "reads after it:", String(readCount() - before), "1");
      look(
        moment,
        stored
          ? { red: null, warns: false, leave: null }
          : { red: null, warns: true, leave: LEAVE.en },
      );
      if (stored)
        shows(moment, /^You sent this budget\./, "the budget that waits");
    }

    // C. A send refused while that read runs: "not known" first, then the reason (as T49). The read
    // that answers after it takes away only "not known": the refusal stays until the next press.
    await open(NEW_BUDGET);
    putDecember("6050", "300");
    reads = "held";
    await send(noAnswer());
    await send(new LedgerError(409, WAITS));
    const refusedC = "C. no clear answer, then a send refused (409, a reason)";
    look(refusedC, { red: BOTH, warns: false, leave: LEAVE_UNKNOWN.en });
    sheet = STORED;
    await settle(() => {
      for (const answer of held) answer();
    });
    const answeredC = `${refusedC}, then the read answers with the amounts on the server`;
    look(answeredC, { red: REASON, warns: false, leave: null });
    shows(answeredC, /^You sent this budget\./, "the budget that waits");

    // D. The late save: a read finds no amounts, then the server stores the send. The next send is
    // refused as a conflict, and the page reads again: it shows the budget that waits.
    await open(NEW_BUDGET);
    putDecember("6050", "300");
    await send(noAnswer());
    look("D. a send with no clear answer, and a read without the amounts", {
      red: null,
      warns: true,
      leave: LEAVE.en,
    });
    sheet = STORED;
    const beforeD = readCount();
    await send(new LedgerError(409, WAITS));
    const lateD = "D. the late save, then a send refused (409, a reason)";
    check(lateD, "reads after it:", String(readCount() - beforeD), "1");
    look(lateD, { red: REASON, warns: false, leave: null });
    shows(lateD, /^You sent this budget\./, "the budget that waits");

    // E. Approve and Send back. A read that works takes away "not known". Cancel of Send back reads
    // the page again after no clear answer in that dialog, and only then.
    await open(SHEET, owner);
    let beforeE = readCount();
    vi.mocked(api.decide).mockRejectedValueOnce(noAnswer());
    await settle(() => {
      click("Approve budget");
    });
    const approveE = "E. Approve with no clear answer";
    check(approveE, "reads after it:", String(readCount() - beforeE), "0");
    look(approveE, { red: NOT_KNOWN, warns: false, leave: null });
    sheet = decided("APPROVED");
    change({ active: false });
    await settle(() => {
      change({ active: true });
    });
    look(`${approveE}, then a read that shows it approved`, {
      red: null,
      warns: false,
      leave: null,
    });

    const sendBack = (answer: Error) => {
      vi.mocked(api.decide).mockRejectedValueOnce(answer);
      return settle(() => {
        if (screen.queryByRole("dialog") === null) {
          click("Send back");
          fireEvent.change(
            within(screen.getByRole("dialog")).getByLabelText(/^Reason/),
            { target: { value: "Made-up words" } },
          );
        }
        fireEvent.click(
          within(screen.getByRole("dialog")).getByRole("button", {
            name: "Send back",
          }),
        );
      });
    };
    const MADE_UP = "Made-up reason.";
    const refusedE = `This could not be completed: ${MADE_UP}`;
    // Each: the answers to the presses in the dialog, its red message, the reads at Cancel, and if
    // the page after that read is looked at.
    const cancels: readonly [string, Error[], string, string, boolean][] = [
      ["Send back with no clear answer", [noAnswer()], NOT_KNOWN, "1", true],
      [
        "Send back with no clear answer, then refused (422, a reason)",
        [noAnswer(), new LedgerError(422, MADE_UP)],
        `${NOT_KNOWN} ${refusedE}`,
        "1",
        false,
      ],
      [
        "Send back refused (422, a reason)",
        [new LedgerError(422, MADE_UP)],
        refusedE,
        "0",
        false,
      ],
    ];
    for (const [name, answers, red, readsAtCancel, lookAfter] of cancels) {
      const moment = `E. ${name}`;
      await open(SHEET, owner);
      for (const answer of answers) await sendBack(answer);
      dialogRed(moment, red);
      beforeE = readCount();
      await settle(() => {
        click("Cancel");
      });
      check(
        `${moment}, then Cancel`,
        "reads:",
        String(readCount() - beforeE),
        readsAtCancel,
      );
      if (lookAfter)
        look(`${moment}, then Cancel and a read that works`, {
          red: null,
          warns: false,
          leave: null,
        });
    }

    // F. A send of 2027 with no clear answer: its red message shows only on 2027.
    await open(NEW_BUDGET);
    putDecember("6050", "300");
    reads = "held";
    await send(noAnswer());
    reads = "work";
    await settle(() => {
      click("2026");
    });
    const otherYearF = "F. 2027 not known, on the page of 2026";
    shows(otherYearF, "Budget 2026", "the heading of 2026");
    look(otherYearF, { red: null, warns: false, leave: LEAVE_UNKNOWN.en });

    // G. A send of 2026 that goes through says nothing of the send of 2027.
    putDecember("6050", "250");
    await send(null);
    const sentG = "G. 2027 not known, then a send of 2026 that went through";
    shows(sentG, "Budget 2026 sent to the Owner.", "that 2026 was sent");
    reads = "fail";
    await settle(() => {
      click("2027");
    });
    look(`${sentG}, then a failed read of 2027`, {
      red: NOT_KNOWN,
      warns: false,
      leave: LEAVE_UNKNOWN.en,
    });

    // H. A refusal shows only on its own Property and year, on the sheet and after a failed read.
    await open(NEW_BUDGET);
    putDecember("6050", "300");
    await send(new LedgerError(422, WAITS));
    const refusedH = "H. a send of 2027 refused (422, a reason)";
    look(refusedH, { red: REASON, warns: true, leave: LEAVE.en });
    await settle(() => {
      click("2026");
    });
    look(`${refusedH}, on the page of 2026`, {
      red: null,
      warns: false,
      leave: LEAVE.en,
    });
    reads = "fail";
    await settle(() => {
      click("2027");
    });
    look(`${refusedH}, then a failed read of 2027`, {
      red: REASON,
      warns: false,
      leave: LEAVE.en,
    });
    await settle(() => {
      change({ propertyId: "prop-2" });
    });
    look(`${refusedH}, then a failed read of another Property`, {
      red: null,
      warns: false,
      leave: LEAVE.en,
    });
    reads = "work";
    await settle(() => {
      change({ propertyId: "prop-1" });
    });
    look(`${refusedH}, then back on the sheet of 2027`, {
      red: REASON,
      warns: true,
      leave: LEAVE.en,
    });

    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("TEST-FE-2881 a refused Budget dialog marks its wrong boxes aria-invalid, and the error summary lists them (UX-46, T32)", async () => {
    const tick = () =>
      act(async () => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      });
    const MONTH_NAMES = [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ];

    // The edit dialog of one account: 13 boxes, so a long form with an error summary.
    render(
      <>
        {accountantPage(
          fakeApi({ read: vi.fn(() => Promise.resolve(NEW_BUDGET)) }),
        )}
        <ErrorSummaries language="en" />
      </>,
    );
    await screen.findByRole("button", { name: /^6050 ·/ });
    const dialog = openAccount("6050");
    const wrong = new Map([
      ["January", "abc"],
      ["March", "-5"],
    ]);
    for (const [month, value] of wrong)
      fireEvent.change(within(dialog).getByLabelText(month), {
        target: { value },
      });
    fireEvent.click(
      within(dialog).getByRole("button", { name: USE_AMOUNTS.en }),
    );
    await tick();
    MONTH_NAMES.forEach((month, index) => {
      const box = within(dialog).getByLabelText(month);
      const marked = box.getAttribute("aria-invalid") === "true";
      if (wrong.has(month)) {
        expect
          .soft(
            marked,
            `Budget edit dialog: the ${month} box is not marked aria-invalid`,
          )
          .toBe(true);
        const message = `bu-${String(index + 1)}-e`;
        expect
          .soft(
            (box.getAttribute("aria-describedby") ?? "").split(/\s+/),
            `Budget edit dialog: the ${month} box does not point to its red message ${message}`,
          )
          .toContain(message);
      } else
        expect
          .soft(
            marked,
            `Budget edit dialog: the ${month} box is marked although its amount is right`,
          )
          .toBe(false);
    });
    expect
      .soft(
        within(dialog).queryByText("Check these 2 boxes"),
        'Budget edit dialog: the error summary "Check these 2 boxes" is not shown',
      )
      .not.toBeNull();
    for (const month of wrong.keys())
      expect
        .soft(
          within(dialog).queryByRole("button", {
            name: `${month}: Type an amount of 0 or more, like 1,250.00.`,
          }),
          `Budget edit dialog: the error summary has no line for ${month}`,
        )
        .not.toBeNull();

    // The note dialog of the Owner's own budget, sent with no note.
    cleanup();
    show(
      fakeApi({
        read: vi.fn(() =>
          Promise.resolve({ ...SHEET, budgets: [], earlier_lines: RENT }),
        ),
      }),
      OWNER,
      OWNER_ID,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Save and approve" }),
    );
    const note = await screen.findByRole("dialog");
    fireEvent.click(
      within(note).getByRole("button", { name: "Save and approve" }),
    );
    expect(await within(note).findByText("Add a note.")).toBeInTheDocument();
    const box = within(note).getByLabelText(/^Note/);
    expect
      .soft(
        box.getAttribute("aria-invalid"),
        "Budget note: the note box is not marked aria-invalid",
      )
      .toBe("true");
    expect
      .soft(
        (box.getAttribute("aria-describedby") ?? "").split(/\s+/),
        "Budget note: the note box does not point to its red message bu-note-e",
      )
      .toContain("bu-note-e");
  });

  it('TEST-FE-2922 (UX-46) "Fill all months" copies only a clear amount: an unclear or empty "Same amount every month" keeps the months, and is marked at its own box with the cursor on it until it is right', async () => {
    const MESSAGE = "Type an amount of 0 or more, like 1,250.00.";
    const SAME = "Same amount every month";
    const FILL = "Fill all months";
    const MONTH_NAMES = [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ];
    /** $200.00 in every month, and December typed by hand, so a fill that went through shows. */
    const BEFORE = MONTH_NAMES.map((month) =>
      month === "December" ? "300" : "200.00",
    );

    /** The page with the two rules that App draws once for every form. */
    function AsInApp() {
      useFocusAfterRefusedForm();
      return (
        <>
          {accountantPage(
            fakeApi({ read: vi.fn(() => Promise.resolve(NEW_BUDGET)) }),
          )}
          <ErrorSummaries language="en" />
        </>
      );
    }
    const open = async () => {
      cleanup();
      render(<AsInApp />);
      await screen.findByRole("button", { name: /^6050 ·/ });
      openAccount("6050");
      type("December", "300");
    };
    const box = (label: string) =>
      within(screen.getByRole("dialog")).getByLabelText<HTMLInputElement>(
        label,
      );
    const type = (label: string, value: string) => {
      fireEvent.change(box(label), { target: { value } });
    };
    /** Presses a button of the dialog as a person does: the cursor is on it first. */
    const press = async (name: string) => {
      const button = within(screen.getByRole("dialog")).getByRole("button", {
        name,
      });
      button.focus();
      fireEvent.click(button);
      await act(async () => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      });
    };
    const months = (moment: string, want: readonly string[]) => {
      const found = MONTH_NAMES.map((month) => box(month).value);
      const at = found.findIndex((value, index) => value !== want[index]);
      expect
        .soft(
          found,
          `${moment}: ${MONTH_NAMES[at] ?? "every month"} is "${found[at] ?? ""}", want "${want[at] ?? ""}"`,
        )
        .toEqual(want);
    };
    /** The mark of the box and the message it points to in its own field. */
    const look = (moment: string, wrong: boolean) => {
      const same = box(SAME);
      const marked = same.getAttribute("aria-invalid") === "true";
      expect
        .soft(
          marked,
          `${moment}: the "${SAME}" box is ${marked ? "" : "not "}marked aria-invalid`,
        )
        .toBe(wrong);
      const said = (same.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .map((id) => document.getElementById(id))
        .filter(
          (one) =>
            one?.classList.contains("ui-error") === true &&
            same.closest(".ui-field")?.contains(one) === true,
        )
        .map((one) => one?.textContent)
        .join(" ");
      expect
        .soft(
          said,
          `${moment}: the message that the "${SAME}" box points to in its own field is "${said}"`,
        )
        .toBe(wrong ? MESSAGE : "");
    };
    /** After "Use these amounts": the dialog is closed, and the page has this December. */
    const used = (moment: string, want: string) => {
      const closed = screen.queryByRole("dialog") === null;
      expect
        .soft(
          closed,
          `${moment}: "${USE_AMOUNTS.en}" is refused, and the dialog stays open`,
        )
        .toBe(true);
      if (!closed) return;
      const found = december("6050");
      expect
        .soft(found, `${moment}: December on the page is ${found}`)
        .toBe(want);
    };

    const cases: readonly { typed: string; page: string | null }[] = [
      { typed: "12,5", page: null },
      { typed: "1.250", page: null },
      { typed: "", page: null },
      { typed: "0", page: "$0.00" },
      { typed: "1,250", page: "$1,250.00" },
    ];
    for (const { typed, page } of cases) {
      const moment = `Same amount "${typed}"`;
      await open();
      type(SAME, typed);
      look(`${moment}, before the press`, false);
      await press(FILL);
      const filled = `${moment}, after "${FILL}"`;

      if (page !== null) {
        months(
          filled,
          MONTH_NAMES.map(() => typed),
        );
        look(filled, false);
        await press(USE_AMOUNTS.en);
        used(filled, page);
        continue;
      }

      months(filled, BEFORE);
      look(filled, true);
      const at = document.activeElement;
      expect
        .soft(
          at === box(SAME),
          `${filled}: the cursor is on ${at instanceof HTMLButtonElement ? `the button "${at.textContent}"` : "another place"}, not on the "${SAME}" box`,
        )
        .toBe(true);

      type(SAME, "abc");
      look(`${filled}, then "abc" typed`, true);
      type(SAME, "1,250");
      const right = `${filled}, then "1,250" typed without a press`;
      look(right, false);
      months(right, BEFORE);
      type(SAME, "12,5");
      look(`${right}, then "12,5" typed without a press`, false);
      type(SAME, "1,250");
      await press(FILL);
      months(
        `${filled}, then "1,250" and "${FILL}"`,
        MONTH_NAMES.map(() => "1,250"),
      );
    }

    // "Use these amounts" does not read this box: an unclear text in it does not stop the form.
    const unread = `Same amount "12,5", "${FILL}", then "${USE_AMOUNTS.en}"`;
    await open();
    type(SAME, "12,5");
    await press(FILL);
    await press(USE_AMOUNTS.en);
    used(unread, "$300.00");

    // A press that a month stops takes the mark of this box away, so the summary has only the month.
    const stopped = `${unread} with a wrong January`;
    await open();
    type(SAME, "12,5");
    await press(FILL);
    type("January", "abc");
    await press(USE_AMOUNTS.en);
    look(stopped, false);
    const lines = within(screen.getByRole("dialog"))
      .queryAllByRole("button")
      .map((button) => button.textContent)
      .filter((text) => text.endsWith(MESSAGE));
    expect
      .soft(
        lines,
        `${stopped}: the summary at the top lists ${String(lines.length)} boxes: ${lines.join(" ")}`,
      )
      .toEqual([`January: ${MESSAGE}`]);

    // A good fill makes every month right, so it takes the old marks of the months away.
    const cleared = `Same amount "300" and "${FILL}" after a refused January`;
    await open();
    type("January", "abc");
    await press(USE_AMOUNTS.en);
    expect(box("January")).toHaveAttribute("aria-invalid", "true");
    type(SAME, "300");
    await press(FILL);
    months(
      cleared,
      MONTH_NAMES.map(() => "300"),
    );
    const marked = MONTH_NAMES.filter(
      (month) => box(month).getAttribute("aria-invalid") === "true",
    );
    expect
      .soft(marked, `${cleared}: still marked: ${marked.join(", ")}`)
      .toEqual([]);
    await press(USE_AMOUNTS.en);
    used(cleared, "$300.00");
  });
});
