import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  A_KEY,
  type Answer,
  answers,
  EARLIER_SAVED,
  faultList,
  inputBeside,
  keptSaves,
  keyBeside,
  keyForm,
  lost,
  NOT_KNOWN,
  NOT_SAVED,
  refuses,
  SAME_BUTTON,
  signIn,
  UNREAD,
} from "../test/ledgerSaves";
import { BankCashPage } from "./BankCashPage";
import {
  type BankBook,
  type BankCash,
  type CashApi,
  cashApi,
  type CountHold,
} from "./cashClient";
import { LedgerError } from "./ledgerClient";

afterEach(() => {
  cleanup();
});

const OCTOBER = {
  id: "p-10",
  starts_on: "2026-10-01",
  ends_on: "2026-10-31",
  status: "OPEN",
  matched: false,
  counted: false,
};

const SEPTEMBER = {
  id: "p-09",
  starts_on: "2026-09-01",
  ends_on: "2026-09-30",
  status: "OPEN",
  matched: true,
  counted: true,
};

const BANK: BankCash["banks"][number] = {
  code: "1020",
  name_en: "ABA Bank · USD account",
  name_km: null,
  cash_kind: "BANK",
  book_cents: 1_610_357,
  riel_held: null,
  lines: [
    {
      line_id: "line-1",
      entry_number: "JE260563",
      entry_date: "2026-10-31",
      description: "Payment received",
      memo: "RCP260153",
      debit_cents: 45_795,
      credit_cents: 0,
      riel_minor: null,
    },
    {
      line_id: "line-2",
      entry_number: "JE260560",
      entry_date: "2026-10-20",
      description: "Expense EX260040",
      memo: null,
      debit_cents: 0,
      credit_cents: 1_000,
      riel_minor: null,
    },
  ],
  match: null,
};

const DATA: BankCash = {
  today: "2026-11-03",
  cash_count_limit_cents: 500,
  months: [OCTOBER, SEPTEMBER],
  month: OCTOBER,
  rate: { id: "rate-1", khr_per_usd: 4_100 },
  petty: {
    code: "1030",
    float_cents: 20_000,
    balance_cents: 15_550,
    waiting: [{ request_number: "ER260007", amount_cents: 2_800 }],
  },
  riel: {
    code: "1011",
    held_riel: 410_000,
    book_cents: 10_020,
    last_month_end: "2026-10-31",
    last_entry_number: "JE260565",
  },
  riel_bank: null,
  money_accounts: [
    {
      code: "1010",
      name_en: "Cash on hand (USD)",
      name_km: null,
      cash_kind: "CASH_USD",
      balance_cents: 50_000,
    },
    {
      code: "1011",
      name_en: "Cash on hand (KHR)",
      name_km: null,
      cash_kind: "CASH_KHR",
      balance_cents: 10_020,
    },
    {
      code: "1020",
      name_en: "ABA Bank · USD account",
      name_km: null,
      cash_kind: "BANK",
      balance_cents: 1_610_357,
    },
    {
      code: "1030",
      name_en: "Petty cash",
      name_km: null,
      cash_kind: "PETTY",
      balance_cents: 15_550,
    },
  ],
  banks: [BANK],
  cash: [
    {
      code: "1010",
      name_en: "Cash on hand (USD)",
      name_km: null,
      cash_kind: "CASH_USD",
      book_cents: 50_000,
      count: null,
    },
    {
      code: "1011",
      name_en: "Cash on hand (KHR)",
      name_km: null,
      cash_kind: "CASH_KHR",
      book_cents: 10_000,
      count: null,
    },
  ],
};

function fakeApi(extra: Partial<CashApi> = {}): CashApi {
  return {
    read: vi.fn(() => Promise.resolve(DATA)),
    entryOf: vi.fn(() => Promise.resolve("JE260570")),
    moveMoney: vi.fn(() => Promise.resolve("move-1")),
    ownerMoney: vi.fn(() => Promise.resolve("owner-1")),
    topUp: vi.fn(() => Promise.resolve("top-1")),
    countCash: vi.fn(() => Promise.resolve({ id: "count-1", waiting: false })),
    countHolds: vi.fn(() => Promise.resolve([])),
    decideCountHold: vi.fn(() => Promise.resolve("count-1")),
    matchBank: vi.fn(() => Promise.resolve("match-1")),
    ...extra,
  };
}

function show(api: CashApi, capabilities: ReadonlySet<string> | null = null) {
  render(
    <BankCashPage
      active
      api={api}
      capabilities={capabilities}
      language="en"
      propertyId="prop-1"
    />,
  );
}

async function press(name: string | RegExp): Promise<void> {
  await waitFor(() => {
    expect(screen.getByRole("button", { name })).toBeEnabled();
  });
  fireEvent.click(screen.getByRole("button", { name }));
}

/** UX-16: opens a section of the page by its underline tab. */
async function openTab(name: string): Promise<void> {
  const tab = await waitFor(() => screen.getByRole("tab", { name }));
  fireEvent.click(tab);
}

/** "closed", "open", or "open: " and what the dialog says is wrong. */
function dialogState(): string {
  const dialog = screen.queryByRole("dialog");
  if (dialog === null) return "closed";
  const alert = within(dialog).queryByRole("alert");
  return alert === null ? "open" : `open: ${alert.textContent}`;
}

function savedMessage(): string {
  return (
    document.querySelector(".ui-notice.ok")?.textContent.trim() ?? "not shown"
  );
}

const NOT_MARKED = "not marked";

/** The message at a marked box that the box points to. */
function messageOf(box: HTMLElement): string {
  if (box.getAttribute("aria-invalid") !== "true") return NOT_MARKED;
  const place = box.closest(".ui-field, td");
  const messages = (box.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .map((id) => document.getElementById(id))
    .filter(
      (element): element is HTMLElement =>
        element !== null &&
        element.classList.contains("ui-error") &&
        place?.contains(element) === true,
    )
    .map((element) => element.textContent);
  return messages.length === 0
    ? "marked, and points to no message at the box"
    : messages.join(" | ");
}

describe("Bank and cash", () => {
  it("TEST-FE-2612 (DL-341) Transfer is the head's one filled button; Top up and Capital are outline", async () => {
    show(fakeApi());
    await screen.findByText("$200.00");
    expect(screen.getByRole("button", { name: "Fund transfer" })).toHaveClass(
      "primary",
    );
    for (const name of ["Top up petty cash", "Owner's capital and drawings"])
      expect(screen.getByRole("button", { name })).not.toHaveClass("primary");
    // UI standard UX-10 (DL-388): the filled button is the rightmost of the page header.
    const transfer = screen.getByRole("button", { name: "Fund transfer" });
    expect(transfer.parentElement).toHaveClass("ui-pagehead-actions");
    expect(transfer.parentElement?.lastElementChild).toBe(transfer);
    expect(
      screen.getByText(
        "The balance of each account, and how far it is matched with the bank statement or counted.",
      ),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2785 (UX-16, UX-17) Bank and cash moves between Bank reconciliation and Cash count with underline tabs, not a boxed switch: one tab row named Bank and cash, the open tab marked, its panel named by it", async () => {
    show(fakeApi());
    const region = await screen.findByRole("region", { name: "Bank and cash" });
    expect(
      region.querySelector(".ui-seg"),
      "UX-17: Bank and cash moves between its sections with a boxed switch (ui-seg); sections are underline tabs (SubTabs, UX-16)",
    ).toBeNull();
    const row = within(region).getByRole("tablist", { name: "Bank and cash" });
    expect(row).toHaveClass("ui-subtabs");
    const tabs = within(row).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Bank reconciliation",
      "Cash count",
    ]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs[1]).toHaveAttribute("aria-selected", "false");
    expect(
      within(region).getByRole("tabpanel", { name: "Bank reconciliation" }),
    ).toBeInTheDocument();
    await openTab("Cash count");
    expect(
      within(row).getByRole("tab", { name: "Cash count" }),
    ).toHaveAttribute("aria-selected", "true");
    const panel = within(region).getByRole("tabpanel", { name: "Cash count" });
    expect(
      within(panel).getByRole("button", { name: "Save count" }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1182 shows the petty cash float, the riel held and the month to match", async () => {
    const api = fakeApi();
    show(api);
    expect(await screen.findByText("$200.00")).toBeInTheDocument();
    expect(screen.getByText("$155.50")).toBeInTheDocument();
    expect(screen.getByText("$44.50")).toBeInTheDocument();
    expect(
      screen.getByText(/Unrecorded petty cash receipts: 1, totaling \$28\.00/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ER260007" })).toHaveAttribute(
      "href",
      "#/exreqs/ER260007",
    );
    expect(screen.getByText("410,000 ៛")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "JE260565" })).toBeInTheDocument();
    expect(screen.getByLabelText("Month")).toHaveValue("2026-10-01");
    expect(
      screen.getByLabelText("ABA statement balance on 31/10/2026"),
    ).toHaveValue("16103.57");
    expect(api.read).toHaveBeenCalledWith("prop-1", null);
    fireEvent.change(screen.getByLabelText("Month"), {
      target: { value: "2026-09-01" },
    });
    await waitFor(() => {
      expect(api.read).toHaveBeenLastCalledWith("prop-1", "2026-09-01");
    });
  });

  it("TEST-FE-1183 matches the bank once the lines not on the statement are ticked", async () => {
    const api = fakeApi();
    show(api);
    const statement = await screen.findByLabelText(
      "ABA statement balance on 31/10/2026",
    );
    // An overdrawn account shows a balance below zero (owner 28/11/2026).
    fireEvent.change(statement, { target: { value: "-900.00" } });
    expect(statement).toHaveAttribute("aria-invalid", "false");
    expect(
      screen.queryByText("Type the statement balance."),
    ).not.toBeInTheDocument();
    fireEvent.change(statement, { target: { value: "-" } });
    expect(statement).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(statement, { target: { value: "15,645.62" } });
    expect(screen.getByText("Does not match")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Mark as reconciled" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Not on the statement yet: JE260563",
      }),
    );
    expect(screen.getByText("-$457.95")).toBeInTheDocument();
    expect(screen.getByText("Matches")).toBeInTheDocument();
    await press("Mark as reconciled");
    await waitFor(() => {
      expect(api.matchBank).toHaveBeenCalledWith("prop-1", {
        account_code: "1020",
        period_id: "p-10",
        statement_balance_cents: 1_564_562,
        statement_riel: null,
        lines: [{ line_id: "line-2" }],
      });
    });
    expect(
      await screen.findByText("Bank reconciled for October 2026."),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1297 matches the riel bank account in riel and shows the riel it holds", async () => {
    const rielBank: BankCash["banks"][number] = {
      code: "1021",
      name_en: "ABA Bank · KHR account",
      name_km: null,
      cash_kind: "BANK_KHR",
      book_cents: 20_000,
      riel_held: 820_000,
      lines: [
        {
          line_id: "line-r1",
          entry_number: "JE260571",
          entry_date: "2026-10-30",
          description: "Payment received",
          memo: "RCP260160",
          debit_cents: 10_000,
          credit_cents: 0,
          riel_minor: 410_000,
        },
      ],
      match: null,
    };
    const api = fakeApi({
      read: vi.fn(() =>
        Promise.resolve({
          ...DATA,
          banks: [BANK, rielBank],
          riel_bank: {
            code: "1021",
            held_riel: 820_000,
            book_cents: 20_000,
            last_month_end: "2026-10-31",
            last_entry_number: "JE260566",
          },
        }),
      ),
    });
    show(api);
    expect(await screen.findByText("Riel in the bank")).toBeInTheDocument();
    expect(screen.getAllByText("820,000 ៛").length).toBeGreaterThan(0);
    // Ledger design 2 (DL-342): one bank account at a time; the dollar account comes first.
    const account = screen.getByLabelText("Bank account");
    expect(account).toHaveValue("1020");
    expect(screen.getAllByRole("table")).toHaveLength(1);
    fireEvent.change(account, { target: { value: "1021" } });
    const statement = screen.getByLabelText(
      "ABA statement balance on 31/10/2026",
    );
    expect(statement).toHaveValue("820000");
    expect(
      screen.getByText(
        "Type the closing riel balance printed on the ABA riel account statement.",
      ),
    ).toBeInTheDocument();
    fireEvent.change(statement, { target: { value: "410,000" } });
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Not on the statement yet: JE260571",
      }),
    );
    expect(screen.getByText("-410,000 ៛")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Mark as reconciled" });
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    fireEvent.click(button);
    await waitFor(() => {
      expect(api.matchBank).toHaveBeenCalledWith("prop-1", {
        account_code: "1021",
        period_id: "p-10",
        statement_balance_cents: null,
        statement_riel: 410_000,
        lines: [],
      });
    });
  });

  it("TEST-FE-2783 (UX-50) Bank and cash in Khmer shows the account numbers on the Riel cash and Riel in the bank cards in Latin digits", async () => {
    const api = fakeApi({
      read: vi.fn(() =>
        Promise.resolve({
          ...DATA,
          riel_bank: {
            code: "1021",
            held_riel: 820_000,
            book_cents: 20_000,
            last_month_end: "2026-10-31",
            last_entry_number: "JE260566",
          },
        }),
      ),
    });
    render(
      <BankCashPage
        active
        api={api}
        capabilities={null}
        language="km"
        propertyId="prop-1"
      />,
    );
    // Only the two riel cards: other ledger texts are not part of this check.
    const cards = await waitFor(() => {
      const found = [
        '[aria-labelledby="kh-title"]',
        '[aria-labelledby="khb-title"]',
      ].map((selector) => document.querySelector(selector));
      expect(found).not.toContain(null);
      return found.filter((card): card is Element => card !== null);
    });

    /** Every text node and every aria-label, title and placeholder in the cards with a Khmer digit (០-៩). */
    const digit = /[០-៩]/;
    const where = (element: Element | null) =>
      element === null
        ? "(no element)"
        : `${element.tagName.toLowerCase()}${[...element.classList].map((name) => `.${name}`).join("")}`;
    const found: string[] = [];
    for (const card of cards) {
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      for (
        let node = walker.nextNode();
        node !== null;
        node = walker.nextNode()
      ) {
        const text = node.nodeValue ?? "";
        if (digit.test(text))
          found.push(`${where(node.parentElement)} "${text.trim()}"`);
      }
      for (const element of card.querySelectorAll(
        "[aria-label], [title], [placeholder]",
      )) {
        for (const name of ["aria-label", "title", "placeholder"]) {
          const value = element.getAttribute(name);
          if (value !== null && digit.test(value))
            found.push(`${where(element)} [${name}] "${value}"`);
        }
      }
    }
    expect
      .soft(
        found,
        `Bank and cash riel cards (km): UX-50 wants Latin digits (0-9); found Khmer digits in ${String(found.length)} text(s): ${found.join(" | ")}`,
      )
      .toEqual([]);
  });

  it("TEST-FE-1184 shows a matched month and a counted month as done", async () => {
    const done: BankCash = {
      ...DATA,
      month: SEPTEMBER,
      banks: [
        {
          ...BANK,
          lines: [],
          match: {
            statement_balance_cents: 1_500_000,
            statement_riel: null,
            status: "MATCHED",
            by_name: "Dara",
            at: "2026-10-02T09:00:00+07:00",
            lines: 4,
          },
        },
      ],
      cash: DATA.cash.map((account) => ({
        ...account,
        count: {
          counted_on: "2026-09-30",
          counted_cents: account.book_cents - 100,
          book_cents: account.book_cents,
          counted_riel: account.code === "1011" ? 40_590 : null,
          note: "Short at the till",
          entry_number: account.code === "1010" ? "JE260500" : null,
          by_name: "Dara",
          at: "2026-10-01T09:00:00+07:00",
        },
      })),
    };
    show(fakeApi({ read: vi.fn(() => Promise.resolve(done)) }));
    expect(await screen.findByText("Reconciled")).toBeInTheDocument();
    expect(screen.getByText(/^Done by Dara/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Mark as matched" }),
    ).not.toBeInTheDocument();
    await openTab("Cash count");
    expect(screen.getAllByText("Counted").length).toBeGreaterThan(1);
    expect(screen.getByRole("link", { name: "JE260500" })).toBeInTheDocument();
    expect(screen.getByText("40,590 ៛")).toBeInTheDocument();
    expect(screen.getByText("Reason: Short at the till")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save count" }),
    ).not.toBeInTheDocument();
  });

  it("TEST-FE-1185 counts dollars and riel, and a difference needs a reason", async () => {
    const api = fakeApi();
    show(api);
    await openTab("Cash count");
    await press("Save count");
    const messages = [...document.querySelectorAll(".ui-error")].map(
      (message) => message.textContent,
    );
    expect(messages, "Save count with two empty boxes").toEqual([
      "Type an amount of 0 or more, like 1,250.00.",
      "Type whole riel, 0 or more, like 41,000.",
    ]);
    fireEvent.change(screen.getByLabelText("Counted 1010"), {
      target: { value: "499.00" },
    });
    fireEvent.change(screen.getByLabelText("Counted 1011"), {
      target: { value: "410,000" },
    });
    expect(screen.getByText("-$1.00")).toBeInTheDocument();
    await press("Save count");
    expect(screen.getByText("Enter a reason.")).toBeInTheDocument();
    expect(api.countCash).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Reason for any difference"), {
      target: { value: "One dollar short" },
    });
    await press("Save count");
    expect(
      await screen.findByText("Cash count saved for October 2026."),
    ).toBeInTheDocument();
    expect(api.countCash).toHaveBeenNthCalledWith(1, "prop-1", {
      account_code: "1010",
      counted_on: "2026-10-31",
      counted_cents: 49_900,
      counted_riel: null,
      exchange_rate_record_id: null,
      reason: "One dollar short",
    });
    expect(api.countCash).toHaveBeenNthCalledWith(2, "prop-1", {
      account_code: "1011",
      counted_on: "2026-10-31",
      counted_cents: null,
      counted_riel: 410_000,
      exchange_rate_record_id: "rate-1",
      reason: null,
    });
  });

  it("TEST-FE-1186 moves money between places and says which entry it made", async () => {
    const api = fakeApi();
    show(api);
    await press("Fund transfer");
    const dialog = await screen.findByRole("dialog");
    const from = within(dialog).getByLabelText("From");
    expect(
      within(from).queryByRole("option", { name: /1030/ }),
    ).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("To"), {
      target: { value: "1010" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Transfer funds" }),
    );
    expect(dialog).toHaveTextContent("Choose two different accounts.");
    fireEvent.change(within(dialog).getByLabelText("To"), {
      target: { value: "1020" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "600" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Transfer funds" }),
    );
    expect(dialog).toHaveTextContent(
      "The From account does not have enough funds. Enter a smaller amount.",
    );
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "300" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Transfer funds" }),
    );
    expect(
      await screen.findByText("Funds transferred. Entry JE260570."),
    ).toBeInTheDocument();
    expect(api.moveMoney).toHaveBeenCalledWith(
      "prop-1",
      {
        moved_on: "2026-11-03",
        from_code: "1010",
        to_code: "1020",
        amount_cents: 30_000,
        received_cents: null,
        riel_amount_minor: null,
        exchange_rate_record_id: null,
      },
      A_KEY,
    );
    expect(api.entryOf).toHaveBeenCalledWith("prop-1", "money-move", "move-1");
  });

  it("TEST-FE-2819 (UX-45, DL-397) Bank and cash: a transfer with no clear answer says it is not known if this was saved and to press the same button again; a saved transfer whose entry number cannot be read says that it was saved; neither says that it was not saved", async () => {
    const cases: [
      name: string,
      extra: Partial<CashApi>,
      dialog: string,
      message: string,
    ][] = [];
    for (const error of [new LedgerError(), new LedgerError(503, null)]) {
      const how = String(error.status ?? "no answer");
      cases.push(
        [
          `the transfer got no clear answer (${how})`,
          { moveMoney: vi.fn(() => Promise.reject(error)) },
          `open: ${SAME_BUTTON}`,
          "not shown",
        ],
        [
          `the transfer was saved and its entry number could not be read (${how})`,
          { entryOf: vi.fn(() => Promise.reject(error)) },
          "closed",
          `Funds transferred. Entry —. ${UNREAD}`,
        ],
      );
    }
    for (const [name, extra, right, message] of cases) {
      cleanup();
      const api = fakeApi(extra);
      show(api);
      await press("Fund transfer");
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
        target: { value: "300" },
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Transfer funds" }),
      );
      await waitFor(() => {
        expect(dialogState()).not.toBe("open");
      });
      const where = `Bank and cash, Fund transfer, ${name}`;
      expect.soft(dialogState(), `${where}: the dialog`).toBe(right);
      expect.soft(savedMessage(), `${where}: the saved message`).toBe(message);
      expect
        .soft(api.moveMoney, `${where}: the times the transfer was sent`)
        .toHaveBeenCalledTimes(1);
    }
  });

  it("TEST-FE-1187 changes riel at the rate typed and shows the gain", async () => {
    const api = fakeApi();
    show(api);
    await press("Fund transfer");
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("From"), {
      target: { value: "1011" },
    });
    expect(
      within(dialog).getByLabelText("Exchange rate (riel per $1)"),
    ).toHaveValue("4100");
    fireEvent.change(within(dialog).getByLabelText(/^Riel amount/), {
      target: { value: "205,000" },
    });
    fireEvent.change(
      within(dialog).getByLabelText("Exchange rate (riel per $1)"),
      {
        target: { value: "4000" },
      },
    );
    expect(dialog).toHaveTextContent(
      "You receive $51.25. Book value of this riel: $50.10. Exchange gain $1.15 goes to 4100.",
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Transfer funds" }),
    );
    await screen.findByText("Funds transferred. Entry JE260570.");
    expect(api.moveMoney).toHaveBeenCalledWith(
      "prop-1",
      {
        moved_on: "2026-11-03",
        from_code: "1011",
        to_code: "1020",
        amount_cents: 5_010,
        received_cents: 5_125,
        riel_amount_minor: 205_000,
        exchange_rate_record_id: "rate-1",
      },
      A_KEY,
    );
  });

  it("TEST-FE-2901 the riel rate of Fund transfer is whole riel: 4100, 4,100, 4.100 and 4 100 are 4100, and an unclear rate is refused and never sent", async () => {
    const REFUSED = "Type the rate in whole riel, more than 0, like 4,100.";
    // 205,000 riel at 4,100 riel for $1 is $50.00.
    const cases: readonly (readonly [typed: string, good: boolean])[] = [
      ["4100", true],
      ["4,100", true],
      ["4.100", true],
      ["4 100", true],
      ["41,00", false],
      ["41 00", false],
      ["4,1,00", false],
      ["4.1", false],
      ["4100.50", false],
      ["0", false],
    ];
    for (const [typed, good] of cases) {
      cleanup();
      const moveMoney = vi.fn<CashApi["moveMoney"]>(() =>
        Promise.resolve("move-1"),
      );
      show(fakeApi({ moveMoney }));
      await press("Fund transfer");
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText("From"), {
        target: { value: "1011" },
      });
      fireEvent.change(within(dialog).getByLabelText(/^Riel amount/), {
        target: { value: "205,000" },
      });
      fireEvent.change(
        within(dialog).getByLabelText("Exchange rate (riel per $1)"),
        { target: { value: typed } },
      );
      const shown =
        /You receive (.+?)\. Book value/.exec(dialog.textContent)?.[1] ??
        "not shown";
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Transfer funds" }),
      );
      const outcome = () => {
        const open = screen.queryByRole("dialog");
        return open === null
          ? "closed"
          : (open.querySelector(".ui-error")?.textContent ?? "open");
      };
      await waitFor(() => {
        expect(outcome()).not.toBe("open");
      });
      const where = `Fund transfer, 205,000 riel at the rate "${typed}"`;
      expect
        .soft(
          shown,
          `${where}: the dollars the dialog says you receive are ${shown}`,
        )
        .toBe(good ? "$50.00" : "—");
      expect
        .soft(outcome(), `${where}: the dialog after Transfer funds`)
        .toBe(good ? "closed" : REFUSED);
      expect
        .soft(
          moveMoney.mock.calls.map(([, body]) => body.received_cents),
          `${where}: the cents received that the app sent`,
        )
        .toEqual(good ? [5_000] : []);
    }
  });

  it("TEST-FE-2903 (UX-46, DL-407) Fund transfer, Cash count and the riel bank statement read whole riel and never more than was typed; each wrong box is marked with its message at the box, the messages at the boxes go when an account of the transfer changes, and with no clear rate you receive —", async () => {
    const RIEL = "Type whole riel, more than 0, like 41,000.";
    const RATE = "Type the rate in whole riel, more than 0, like 4,100.";
    const DOLLARS = "Type the amount, like 12.50 or 1,250.00.";
    const FUNDS =
      "The From account does not have enough funds. Enter a smaller amount.";
    const COUNTED_RIEL = "Type whole riel, 0 or more, like 41,000.";
    const COUNTED_DOLLARS = "Type an amount of 0 or more, like 1,250.00.";
    const STATEMENT_RIEL =
      "Type the statement balance in whole riel, like 41,000.";
    /** What was typed, and the riel it is; null when it is refused. */
    const forms: readonly (readonly [typed: string, riel: number | null])[] = [
      ["41000", 41_000],
      ["41,000", 41_000],
      ["41.000", 41_000],
      ["41 000", 41_000],
      ["41,00", null],
      ["12,5", null],
      ["12.50", null],
      ["1,25,000", null],
    ];
    // Each part ends with one failure (expect.soft) that lists its faults.
    const { state, report } = faultList();
    const checkBox = (where: string, box: HTMLElement, says: string) => {
      state(where)("the box", messageOf(box), says);
    };
    const checkSent = (
      where: string,
      sent: readonly (number | null | undefined)[],
      right: number | null,
    ) => {
      const words = (riel: readonly (number | null | undefined)[]) =>
        riel.length === 0
          ? "nothing sent"
          : `sent ${riel.map(String).join(", ")} riel`;
      state(where)(
        "the save",
        words(sent),
        words(right === null ? [] : [right]),
      );
    };

    // 1. Fund transfer. Riel cash holds 410,000 riel, worth $100.20 in the books.
    const AMOUNT = /^Amount/;
    const RIEL_OUT = /^Riel amount/;
    const RIEL_IN = /^Riel received/;
    const RATE_BOX = "Exchange rate (riel per $1)";
    type Typed = readonly (readonly [label: string | RegExp, value: string])[];
    const openTransfer = async (
      api: CashApi,
      from: string,
      to: string,
      typed: Typed,
    ): Promise<HTMLElement> => {
      cleanup();
      show(api);
      await press("Fund transfer");
      const dialog = await screen.findByRole("dialog");
      type(dialog, "From", from);
      type(dialog, "To", to);
      for (const [label, value] of typed) type(dialog, label, value);
      return dialog;
    };
    const send = async (dialog: HTMLElement) => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Transfer funds" }),
      );
      await settled();
    };
    const sentRiel = (api: CashApi) =>
      vi.mocked(api.moveMoney).mock.calls.map(([, body]) => {
        return body.riel_amount_minor;
      });
    const ways: readonly {
      name: string;
      from: string;
      to: string;
      box: RegExp;
      first: Typed;
    }[] = [
      { name: "riel", from: "1011", to: "1020", box: RIEL_OUT, first: [] },
      {
        name: "riel received",
        from: "1010",
        to: "1011",
        box: RIEL_IN,
        first: [[AMOUNT, "10"]],
      },
    ];
    for (const { name, from, to, box, first } of ways)
      for (const [typed, right] of [...forms, ["0", null] as const]) {
        const api = fakeApi();
        const dialog = await openTransfer(api, from, to, [
          ...first,
          [box, typed],
        ]);
        const field = within(dialog).getByLabelText(box);
        await send(dialog);
        const where = `Fund transfer, ${name} "${typed}"`;
        checkSent(where, sentRiel(api), right);
        if (right === null) checkBox(where, field, RIEL);
      }

    // The other wrong boxes; both the riel and the rate are marked at one press.
    const wrong: readonly {
      name: string;
      from: string;
      typed: Typed;
      says: Typed;
    }[] = [
      {
        name: 'riel "41,000" at the rate "41,00"',
        from: "1011",
        typed: [
          [RIEL_OUT, "41,000"],
          [RATE_BOX, "41,00"],
        ],
        says: [
          [RIEL_OUT, NOT_MARKED],
          [RATE_BOX, RATE],
        ],
      },
      {
        name: 'riel "12.50" at the rate "0"',
        from: "1011",
        typed: [
          [RIEL_OUT, "12.50"],
          [RATE_BOX, "0"],
        ],
        says: [
          [RIEL_OUT, RIEL],
          [RATE_BOX, RATE],
        ],
      },
      {
        name: 'riel "410,001", more than is held',
        from: "1011",
        typed: [[RIEL_OUT, "410,001"]],
        says: [
          [RIEL_OUT, FUNDS],
          [RATE_BOX, NOT_MARKED],
        ],
      },
      {
        name: 'dollars "12,5"',
        from: "1010",
        typed: [[AMOUNT, "12,5"]],
        says: [[AMOUNT, DOLLARS]],
      },
      {
        name: 'dollars "600", more than is held',
        from: "1010",
        typed: [[AMOUNT, "600"]],
        says: [[AMOUNT, FUNDS]],
      },
    ];
    for (const { name, from, typed, says } of wrong) {
      const api = fakeApi();
      const dialog = await openTransfer(api, from, "1020", typed);
      const fields = says.map(
        ([label, message]) =>
          [label, within(dialog).getByLabelText(label), message] as const,
      );
      await send(dialog);
      const where = `Fund transfer, ${name}`;
      checkSent(where, sentRiel(api), null);
      for (const [label, field, message] of fields)
        checkBox(`${where}, the box ${String(label)}`, field, message);
    }

    // Another account: the messages at the boxes were about the old one.
    const changes: readonly {
      name: string;
      from: string;
      typed: Typed;
      change: readonly [label: "From" | "To", code: string];
    }[] = [
      {
        name: 'riel "12.50" refused, then From is dollar cash',
        from: "1011",
        typed: [[RIEL_OUT, "12.50"]],
        change: ["From", "1010"],
      },
      {
        name: "not enough funds, then From is the bank",
        from: "1010",
        typed: [[AMOUNT, "600"]],
        change: ["From", "1020"],
      },
      {
        name: 'dollars "12,5" refused, then To is riel cash',
        from: "1010",
        typed: [[AMOUNT, "12,5"]],
        change: ["To", "1011"],
      },
    ];
    for (const { name, from, typed, change } of changes) {
      const dialog = await openTransfer(fakeApi(), from, "1020", typed);
      await send(dialog);
      // The set-up: the first press is refused with a message.
      expect(
        dialog.querySelectorAll(".ui-error").length,
        `Fund transfer, ${name}: the messages before the change`,
      ).toBeGreaterThan(0);
      type(dialog, ...change);
      const left = [
        ...dialog.querySelectorAll('[aria-invalid="true"], .ui-error'),
      ].map((element) =>
        element.classList.contains("ui-error")
          ? `"${element.textContent}"`
          : `the marked box ${element.id}`,
      );
      state(`Fund transfer, ${name}`)(
        "still there after the change",
        left.join(", ") || "nothing",
        "nothing",
      );
    }

    // With no clear rate the dollars are not known: "—", and no gain or loss (UX-50).
    for (const rate of ["", "0", "41,00"]) {
      const dialog = await openTransfer(fakeApi(), "1011", "1020", [
        [RIEL_OUT, "205,000"],
        [RATE_BOX, rate],
      ]);
      const line =
        [...dialog.querySelectorAll("p")]
          .map((element) => element.textContent.trim())
          .find((text) => text.startsWith("You receive")) ?? "no line";
      state(`Fund transfer, 205,000 riel at the rate "${rate}"`)(
        "the dialog says",
        line,
        "You receive —. Book value of this riel: $50.10.",
      );
    }
    report("Fund transfer");

    // 2. Cash count: 0 is a count. The books hold $500.00 and $100.00 of riel.
    const openCount = async (api: CashApi, dollars: string, riel: string) => {
      cleanup();
      show(api);
      await openTab("Cash count");
      const boxes = {
        dollars: await screen.findByLabelText("Counted 1010"),
        riel: screen.getByLabelText("Counted 1011"),
      };
      fireEvent.change(boxes.dollars, { target: { value: dollars } });
      fireEvent.change(boxes.riel, { target: { value: riel } });
      type(document.body, "Reason for any difference", "Made-up reason");
      await press("Save count");
      await settled();
      return boxes;
    };
    for (const [typed, right] of [...forms, ["0", 0] as const]) {
      const api = fakeApi();
      const boxes = await openCount(api, "500.00", typed);
      const where = `Cash count, riel "${typed}"`;
      checkSent(
        where,
        vi
          .mocked(api.countCash)
          .mock.calls.filter(([, body]) => body.account_code === "1011")
          .map(([, body]) => body.counted_riel),
        right,
      );
      if (right !== null) continue;
      checkBox(where, boxes.riel, COUNTED_RIEL);
      checkBox(`${where}, the dollar box`, boxes.dollars, NOT_MARKED);
    }
    for (const [dollars, riel, rielSays] of [
      ["12,5", "410,000", NOT_MARKED],
      ["", "", COUNTED_RIEL],
    ] as const) {
      const api = fakeApi();
      const boxes = await openCount(api, dollars, riel);
      const where = `Cash count, dollars "${dollars}" and riel "${riel}"`;
      state(where)(
        "the counts sent",
        String(vi.mocked(api.countCash).mock.calls.length),
        "0",
      );
      checkBox(`${where}, the dollar box`, boxes.dollars, COUNTED_DOLLARS);
      checkBox(`${where}, the riel box`, boxes.riel, rielSays);
    }
    report("Cash count");

    // 3. The bank statement. A minus is allowed here. The books hold the riel that the digits alone
    // make, so a balance that is read too large matches and can be sent.
    const statementOf = async (bank: BankBook, typed: string) => {
      const api = fakeApi({
        read: vi.fn(() => Promise.resolve({ ...DATA, banks: [bank] })),
      });
      cleanup();
      show(api);
      const box = await screen.findByLabelText(
        "ABA statement balance on 31/10/2026",
      );
      fireEvent.change(box, { target: { value: typed } });
      return { api, box };
    };
    for (const [typed, right] of [
      ...forms,
      ["0", 0] as const,
      ["-41,000", -41_000] as const,
      ["-41,00", null] as const,
    ]) {
      const digits = Number(typed.replace(/\D/g, ""));
      const { api, box } = await statementOf(
        {
          code: "1021",
          name_en: "ABA Bank · KHR account",
          name_km: null,
          cash_kind: "BANK_KHR",
          book_cents: 1_000,
          riel_held: typed.startsWith("-") ? -digits : digits,
          lines: [],
          match: null,
        },
        typed,
      );
      const where = `Riel bank statement, "${typed}"`;
      checkBox(where, box, right === null ? STATEMENT_RIEL : NOT_MARKED);
      fireEvent.click(
        screen.getByRole("button", { name: "Mark as reconciled" }),
      );
      await settled();
      checkSent(
        where,
        vi
          .mocked(api.matchBank)
          .mock.calls.map(([, body]) => body.statement_riel),
        right,
      );
    }
    const { box } = await statementOf(BANK, "12,5");
    checkBox(
      'Dollar bank statement, "12,5"',
      box,
      "Type the statement balance.",
    );
    report("The bank statement");
  });

  it("TEST-FE-2921 (UX-46, DL-411) Fund transfer stops a rate or a riel amount far from the app's rate at its box and sends nothing; the same values pressed again are sent and the server decides; for another day, or a saved rate outside 3,000 to 6,000, the server decides at once; after its refusal the same box is marked, and a corrected press sends the same key", async () => {
    const AMOUNT = /^Amount/;
    const RIEL_OUT = /^Riel amount/;
    const RIEL_IN = /^Riel received/;
    const RATE_BOX = "Exchange rate (riel per $1)";
    const BOXES = [
      ["Amount", AMOUNT],
      ["Riel amount", RIEL_OUT],
      ["Exchange rate", RATE_BOX],
      ["Riel received", RIEL_IN],
    ] as const;
    const FUNDS =
      "The From account does not have enough funds. Enter a smaller amount.";
    const REASON =
      "The dollars are more than 5% away from the riel rate of 03/11/2026, 4,100 riel for $1";
    const FOOT = `open: This could not be completed: ${REASON}`;
    const farAnswer = new LedgerError(422, REASON, "TRANSFER_RATE_FAR");
    const closedMonth = new LedgerError(
      422,
      "This month is closed",
      "LEDGER_MONEY_INVALID",
    );
    const noAnswer = new LedgerError();
    const SAVED = "Funds transferred. Entry JE260570.";
    /** The app's rate is 4,100. Riel cash holds 410,000 riel; there is a riel bank account too. */
    const PAGE: BankCash = {
      ...DATA,
      riel_bank: {
        code: "1021",
        held_riel: 820_000,
        book_cents: 20_000,
        last_month_end: "2026-10-31",
        last_entry_number: "JE260566",
      },
      money_accounts: [
        ...DATA.money_accounts,
        {
          code: "1021",
          name_en: "ABA Bank · KHR account",
          name_km: null,
          cash_kind: "BANK_KHR",
          balance_cents: 20_000,
        },
      ],
    };

    type Label = string | RegExp;
    /** One direction of a transfer, with the boxes that make its dollars. */
    interface Way {
      name: string;
      from: string;
      to: string;
      riel: Label;
      /** The other box: the rate, or the dollars. */
      other: Label;
      at: string;
      /** What is marked when the dollars are far from the riel at the app's rate. */
      far: (rate: string) => string;
      /** What is marked after the refusal of the server. */
      refused: string;
      /** Values for 410,000 riel: far, good, and another good one, with the cents each sends. */
      wrong: readonly [typed: string, cents: number];
      good: readonly [typed: string, cents: number];
      better: readonly [typed: string, cents: number];
      /** Another account in place of the first one. */
      account: readonly [label: "From" | "To", code: string];
    }
    const fromRiel = {
      from: "1011",
      riel: RIEL_OUT,
      other: RATE_BOX,
      at: "at the rate",
      far: (rate: string) =>
        `Exchange rate: At this rate the dollars are more than 5% away from the app's rate, ${rate} riel for $1. Check the rate.`,
      refused:
        "Exchange rate: The server refused this rate. The reason is below.",
      wrong: ["410", 100_000],
      good: ["4,100", 10_000],
      better: ["4,000", 10_250],
    } as const;
    const toDollars: Way = {
      ...fromRiel,
      name: "riel to dollars",
      to: "1020",
      account: ["To", "1010"],
    };
    const toRiel: Way = {
      name: "dollars to riel",
      from: "1010",
      to: "1011",
      riel: RIEL_IN,
      other: AMOUNT,
      at: "for the dollars",
      far: (rate) =>
        `Riel received: The dollars are more than 5% away from this riel at the app's rate, ${rate} riel for $1. Check both amounts.`,
      refused:
        "Riel received: The server refused this amount. The reason is below.",
      wrong: ["10.00", 1_000],
      good: ["100.00", 10_000],
      better: ["101.00", 10_100],
      account: ["From", "1020"],
    };
    const rielToRiel: Way = {
      ...fromRiel,
      name: "riel to riel",
      to: "1021",
      account: ["To", "1020"],
    };
    const WAYS = [toDollars, toRiel, rielToRiel];

    /** Opens the dialog and fills it. Each send gets the next failure; after them it is saved. */
    const open = async (
      way: Way,
      riel: string,
      other: string,
      failures: readonly LedgerError[] = [],
      page: BankCash = PAGE,
    ) => {
      cleanup();
      const left = [...failures];
      const moveMoney = vi.fn<CashApi["moveMoney"]>(() => {
        const failure = left.shift();
        return failure === undefined
          ? Promise.resolve("move-1")
          : Promise.reject(failure);
      });
      show(fakeApi({ read: vi.fn(() => Promise.resolve(page)), moveMoney }));
      await press("Fund transfer");
      const dialog = await screen.findByRole("dialog");
      type(dialog, "From", way.from);
      type(dialog, "To", way.to);
      type(dialog, way.riel, riel);
      type(dialog, way.other, other);
      return moveMoney;
    };
    const send = () => sendAndFinish(TRANSFER);
    /** Types in the dialog while it is open; the checks after it name what is wrong. */
    const change = (label: Label, value: string) => {
      const dialog = screen.queryByRole("dialog");
      if (dialog !== null) type(dialog, label, value);
    };
    /** Every marked box of the dialog, with its message. */
    const marks = (): string => {
      const dialog = screen.queryByRole("dialog");
      if (dialog === null) return "the dialog is closed";
      const marked = BOXES.flatMap(([name, label]) => {
        const box = within(dialog).queryByLabelText(label);
        const message = box === null ? NOT_MARKED : messageOf(box);
        return message === NOT_MARKED ? [] : [`${name}: ${message}`];
      });
      return marked.join(" | ") || "none";
    };
    const cents = (...all: number[]) =>
      all.length === 0 ? "nothing sent" : `sent ${all.join(", ")} cents`;
    /** The dollars of each send that the server compares with the riel. */
    const sentBy = (moveMoney: Awaited<ReturnType<typeof open>>) =>
      cents(
        ...moveMoney.mock.calls.map(
          ([, body]) => body.received_cents ?? body.amount_cents,
        ),
      );
    const { state, report } = faultList();

    // 1. Each edge of the limit: 5% of the riel at 4,100, and 1 cent for rounding. A far transfer is
    // stopped at the first press and sent at the second.
    const edges: readonly (readonly [
      way: Way,
      riel: string,
      typed: string,
      cents: number,
      is: "near" | "far",
    ])[] = [
      [toDollars, "410,000", "4,100", 10_000, "near"],
      [toDollars, "410,000", "3,905", 10_499, "near"],
      [toDollars, "410,000", "4,316", 9_500, "near"],
      [toDollars, "410,000", "410", 100_000, "far"],
      [toDollars, "410,000", "3,904", 10_502, "far"],
      [toDollars, "410,000", "4,317", 9_497, "far"],
      [toDollars, "1,000", "4,348", 23, "near"],
      [toDollars, "1,000", "3,846", 26, "near"],
      [toDollars, "1,000", "4,545", 22, "far"],
      [toDollars, "1,000", "3,703", 27, "far"],
      [toDollars, "100", "5,000", 2, "near"],
      [toDollars, "100", "3,333", 3, "near"],
      [toDollars, "100", "10,000", 1, "far"],
      [toDollars, "100", "2,500", 4, "far"],
      [toRiel, "410,000", "94.99", 9_499, "near"],
      [toRiel, "410,000", "105.01", 10_501, "near"],
      [toRiel, "410,000", "94.98", 9_498, "far"],
      [toRiel, "410,000", "105.02", 10_502, "far"],
      [toRiel, "1,000", "0.23", 23, "near"],
      [toRiel, "1,000", "0.26", 26, "near"],
      [toRiel, "1,000", "0.22", 22, "far"],
      [toRiel, "1,000", "0.27", 27, "far"],
      [toRiel, "100", "0.02", 2, "near"],
      [toRiel, "100", "0.03", 3, "near"],
      [toRiel, "100", "0.01", 1, "far"],
      [toRiel, "100", "0.04", 4, "far"],
      [rielToRiel, "410,000", "4,100", 10_000, "near"],
      [rielToRiel, "410,000", "410", 100_000, "far"],
    ];
    for (const [way, riel, typed, right, is] of edges) {
      const measure = state(
        `Fund transfer, ${way.name}, ${riel} riel ${way.at} "${typed}"`,
      );
      const moveMoney = await open(way, riel, typed);
      await send();
      if (is === "far") {
        measure("the save", sentBy(moveMoney), cents());
        measure("the marked boxes", marks(), way.far("4,100"));
        measure("the dialog", dialogState(), "open");
        await send();
      }
      const press = is === "far" ? "the second press" : "the press";
      measure(`the save after ${press}`, sentBy(moveMoney), cents(right));
      measure(`the dialog after ${press}`, dialogState(), "closed");
    }
    report("Near and far from the app's rate");

    // 2. More riel than is held, at a far rate: both boxes are marked at one press.
    {
      const measure = state("Fund transfer, 410,001 riel at the rate 410");
      const moveMoney = await open(toDollars, "410,001", "410");
      await send();
      measure("the save", sentBy(moveMoney), cents());
      measure(
        "the marked boxes",
        marks(),
        `Riel amount: ${FUNDS} | ${toDollars.far("4,100")}`,
      );
      report("More riel than is held, at a far rate");
    }

    // 3. A value changed after the stop is checked again, and then sent when it is pressed again.
    const changes: readonly (readonly [
      way: Way,
      what: string,
      label: Label,
      value: string,
      cents: number,
    ])[] = [
      [toDollars, "another far rate", RATE_BOX, "411", 99_757],
      [toDollars, "other riel", RIEL_OUT, "400,000", 97_561],
      [toDollars, "another account", ...toDollars.account, 100_000],
      [toRiel, "other far dollars", AMOUNT, "10.01", 1_001],
      [toRiel, "other riel", RIEL_IN, "400,000", 1_000],
      [toRiel, "another account", ...toRiel.account, 1_000],
    ];
    for (const [way, what, label, value, right] of changes) {
      const measure = state(`Fund transfer, ${way.name}, stopped, ${what}`);
      const moveMoney = await open(way, "410,000", way.wrong[0]);
      await send();
      change(label, value);
      await send();
      measure("the save after the change", sentBy(moveMoney), cents());
      measure("the marked boxes after the change", marks(), way.far("4,100"));
      await send();
      measure(
        "the save after the same values again",
        sentBy(moveMoney),
        cents(right),
      );
    }
    report("A value that is changed after the stop");

    // 4. The dialog knows only the newest rate, and the server skips one outside 3,000 to 6,000.
    // "Today" is the day that the server gave, 03/11/2026.
    for (const way of [toDollars, toRiel]) {
      for (const day of ["02/11/2026", "04/11/2026"]) {
        const measure = state(`Fund transfer, ${way.name}, dated ${day}`);
        const moveMoney = await open(way, "410,000", way.wrong[0]);
        fireEvent.change(
          within(screen.getByRole("dialog")).getByLabelText(/^Date/, {
            selector: "input",
          }),
          { target: { value: day } },
        );
        await send();
        measure("the save", sentBy(moveMoney), cents(way.wrong[1]));
        measure(
          "the day sent",
          moveMoney.mock.calls[0]?.[1].moved_on ?? "none",
          day.split("/").reverse().join("-"),
        );
      }
      // $100.00 for 410,000 riel is far from each of these rates.
      for (const [saved, shown, checks] of [
        [2_999, "2,999", false],
        [3_000, "3,000", true],
        [6_000, "6,000", true],
        [6_001, "6,001", false],
      ] as const) {
        const measure = state(
          `Fund transfer, ${way.name}, the app's rate is ${shown}`,
        );
        const moveMoney = await open(way, "410,000", way.good[0], [], {
          ...PAGE,
          rate: { id: "rate-1", khr_per_usd: saved },
        });
        await send();
        measure(
          "the save",
          sentBy(moveMoney),
          checks ? cents() : cents(way.good[1]),
        );
        measure(
          "the marked boxes",
          marks(),
          checks ? way.far(shown) : "the dialog is closed",
        );
      }
    }
    report("Who decides: the dialog or the server");

    // 5. The server refuses what the dialog let through, at the first press or after no clear answer.
    for (const way of WAYS) {
      const [good, goodCents] = way.good;
      const [better, betterCents] = way.better;
      for (const [when, failures] of [
        ["at the first press", [farAnswer]],
        ["after no clear answer", [noAnswer, farAnswer]],
      ] as const) {
        const measure = state(
          `Fund transfer, ${way.name}, refused by the server ${when}`,
        );
        const moveMoney = await open(way, "410,000", good, failures);
        await send();
        if (failures.length > 1) await send();
        measure("the marked boxes", marks(), way.refused);
        measure("the dialog", dialogState(), FOOT);
        measure("its button", buttonState(TRANSFER.send, true), "on");
        change(way.other, better);
        await send();
        measure(
          "the saves with the corrected press",
          sentBy(moveMoney),
          cents(...failures.map(() => goodCents), betterCents),
        );
        const keys = new Set(moveMoney.mock.calls.map(([, , key]) => key));
        measure("the keys of its presses", String(keys.size), "1");
        measure(
          "the dialog after the corrected press",
          dialogState(),
          "closed",
        );
        measure("the saved message", savedMessage(), SAVED);
      }

      // Another refusal of the server is not about the rate, so it marks no box.
      const other = state(`Fund transfer, ${way.name}, the month is closed`);
      await open(way, "410,000", good, [closedMonth]);
      await send();
      other("the marked boxes", marks(), "none");

      // No clear answer, and then the dialog stops a far value: the first try may still be saved.
      const measure = state(
        `Fund transfer, ${way.name}, no clear answer, then a far value`,
      );
      const moveMoney = await open(way, "410,000", good, [noAnswer]);
      await send();
      change(way.other, way.wrong[0]);
      await send();
      measure("the saves", sentBy(moveMoney), cents(goodCents));
      measure("the marked boxes", marks(), way.far("4,100"));
      measure("the dialog", dialogState(), `open: ${SAME_BUTTON}`);
      measure("its button", buttonState(TRANSFER.send, true), "on");
    }
    report("After an answer of the server");

    // 6. A mark stays while the value is typed. It goes at the next press or with another account.
    for (const way of WAYS)
      for (const [who, first, failures, mark] of [
        ["the dialog", way.wrong[0], [], way.far("4,100")],
        ["the server", way.good[0], [farAnswer], way.refused],
      ] as const) {
        const measure = state(`Fund transfer, ${way.name}, marked by ${who}`);
        // The press after the mark gets no clear answer, so the dialog stays open.
        await open(way, "410,000", first, [...failures, noAnswer]);
        await send();
        change(way.other, way.better[0]);
        measure("the marked boxes while typing", marks(), mark);
        await send();
        measure("the marked boxes after the next press", marks(), "none");

        await open(way, "410,000", first, [...failures, noAnswer]);
        await send();
        measure("the marked boxes before another account", marks(), mark);
        change(...way.account);
        measure("the marked boxes with another account", marks(), "none");
      }
    report("When a mark goes");
  });

  it("TEST-FE-1188 tops up petty cash only up to the float", async () => {
    const api = fakeApi();
    show(api);
    await press("Top up petty cash");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Petty cash float $200.00. In petty cash now $155.50. You can add up to $44.50.",
    );
    expect(within(dialog).getByLabelText(/^Amount/)).toHaveValue("44.50");
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "50" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Top up" }));
    expect(dialog).toHaveTextContent(
      "This amount is more than the float allows or more than the source account holds. Enter a smaller amount.",
    );
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "44.50" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Top up" }));
    expect(
      await screen.findByText("Petty cash topped up $44.50. Entry JE260570."),
    ).toBeInTheDocument();
    expect(api.topUp).toHaveBeenCalledWith(
      "prop-1",
      {
        topped_up_on: "2026-11-03",
        from_code: "1010",
        amount_cents: 4_450,
      },
      A_KEY,
    );
  });

  it("TEST-FE-1189 lets only the Owner record Owner money, with a note", async () => {
    const reader = fakeApi();
    show(reader, new Set(["ledger.read"]));
    await screen.findByText("$200.00");
    expect(
      screen.queryByRole("button", { name: "Owner money" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Fund transfer" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Mark as matched" }),
    ).not.toBeInTheDocument();
    cleanup();
    const api = fakeApi();
    show(api, new Set(["ledger.read", "ledger.owner_money"]));
    await press("Owner's capital and drawings");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText(/^Owner's drawing/));
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "100" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(dialog).toHaveTextContent("Enter a reason.");
    fireEvent.change(within(dialog).getByLabelText(/^Note/), {
      target: { value: "Owner's school fees" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "Owner's drawing of $100.00 recorded. Entry JE260570.",
      ),
    ).toBeInTheDocument();
    expect(api.ownerMoney).toHaveBeenCalledWith(
      "prop-1",
      {
        direction: "OUT",
        moved_on: "2026-11-03",
        account_code: "1020",
        amount_cents: 10_000,
        note: "Owner's school fees",
      },
      A_KEY,
    );
  });
});

/* ---------- DL-397: Fund transfer, Owner's capital and drawings, Top up petty cash send a key ---------- */

/** One of the three money dialogs, with everything the save needs typed in. */
interface MoneySave {
  name: string;
  /** The button of the page that opens the dialog. */
  opener: string;
  fill: (dialog: HTMLElement) => void;
  send: string;
  /** The field that a press with another input changes, and its other value. */
  other: [label: RegExp, value: string];
  /** The saved message, with this entry number. */
  saved: (entry: string) => string;
}

function type(dialog: HTMLElement, label: string | RegExp, value: string) {
  fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
}

const TRANSFER: MoneySave = {
  name: "Fund transfer",
  opener: "Fund transfer",
  fill: (dialog) => {
    type(dialog, /^Amount/, "300");
  },
  send: "Transfer funds",
  other: [/^Amount/, "200"],
  saved: (entry) => `Funds transferred. Entry ${entry}.`,
};

const RIEL_TRANSFER: MoneySave = {
  ...TRANSFER,
  name: "Fund transfer of riel",
  fill: (dialog) => {
    type(dialog, "From", "1011");
    type(dialog, /^Riel amount/, "205,000");
  },
  other: [/^Riel amount/, "100,000"],
};

const CAPITAL: MoneySave = {
  name: "Capital contribution",
  opener: "Owner's capital and drawings",
  fill: (dialog) => {
    type(dialog, /^Amount/, "100");
    type(dialog, /^Note/, "For the new roof");
  },
  send: "Save",
  other: [/^Amount/, "90"],
  saved: (entry) => `Capital contribution of $100.00 recorded. Entry ${entry}.`,
};

const DRAWING: MoneySave = {
  ...CAPITAL,
  name: "Owner's drawing",
  fill: (dialog) => {
    fireEvent.click(within(dialog).getByLabelText(/^Owner's drawing/));
    CAPITAL.fill(dialog);
  },
  saved: (entry) => `Owner's drawing of $100.00 recorded. Entry ${entry}.`,
};

const TOP_UP: MoneySave = {
  name: "Top up petty cash",
  opener: "Top up petty cash",
  fill: (dialog) => {
    type(dialog, /^Amount/, "44.50");
  },
  send: "Top up",
  other: [/^Amount/, "40"],
  saved: (entry) => `Petty cash topped up $44.50. Entry ${entry}.`,
};

const MONEY_SAVES = [TRANSFER, RIEL_TRANSFER, CAPITAL, DRAWING, TOP_UP];
const OPENERS = [TOP_UP.opener, CAPITAL.opener, TRANSFER.opener];

const recorded = answers(201, { data: { id: "record-1" } });
const entryRead = answers(200, { data: { entry_number: "JE260570" } });
const monthClosed = refuses(
  422,
  "This month is closed",
  "LEDGER_MONEY_INVALID",
);
/** The answers of the server that name nothing of the Ledger. */
const signedOut = refuses(401, "Sign in", "UNAUTHORIZED");
const plain403 = refuses(403, "Not permitted", "FORBIDDEN");
const badBody = refuses(422, "Not the schema", "VALIDATION_ERROR");
/** The key is stored with another input. */
const reusedKey = refuses(409, "Already used", "IDEMPOTENCY_KEY_REUSED");
const notReady = refuses(503, "Not available", "SERVICE_UNAVAILABLE");
const CLOSED_MONTH = "This could not be completed: This month is closed";
/** The dollars are far from the riel rate of the day (DL-411). */
const rateFar = refuses(
  422,
  "The dollars are more than 5% away from the riel rate of 03/11/2026, 4,100 riel for $1",
  "TRANSFER_RATE_FAR",
);
const RATE_FAR =
  "This could not be completed: The dollars are more than 5% away from the riel rate of 03/11/2026, 4,100 riel for $1";

/** The balances of `DATA` after someone else moved money, with a new exchange rate. */
const CHANGED: BankCash = {
  ...DATA,
  rate: { id: "rate-2", khr_per_usd: 4_000 },
  petty: {
    code: "1030",
    float_cents: 20_000,
    balance_cents: 19_000,
    waiting: [],
  },
  riel: {
    code: "1011",
    held_riel: 300_000,
    book_cents: 7_500,
    last_month_end: "2026-10-31",
    last_entry_number: "JE260565",
  },
  money_accounts: DATA.money_accounts.map((account) => ({
    ...account,
    balance_cents: 5_000,
  })),
};
/** Petty cash in `DATA` and in `CHANGED`: it shows which balances the page has. */
const OLD_BALANCE = "$155.50";
const NEW_BALANCE = "$190.00";

/** Lets every promise that can settle now do so, and draws the page again. */
function settled(): Promise<void> {
  return act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

/** The reads of the page. Those started after `hold` stay open until `settle`. */
function pageReads() {
  let held = false;
  let count = 0;
  let waiting: {
    resolve: (data: BankCash) => void;
    reject: (error: Error) => void;
  }[] = [];
  return {
    read: () => {
      count += 1;
      if (!held) return Promise.resolve(DATA);
      return new Promise<BankCash>((resolve, reject) => {
        waiting.push({ resolve, reject });
      });
    },
    /** From now on the reads stay open, and they are counted from 0. */
    hold: () => {
      held = true;
      count = 0;
    },
    count: () => String(count),
    /** The open reads get `CHANGED`, or they fail. The reads stay held. */
    settle: async (how: "answer" | "fail") => {
      for (const one of waiting)
        if (how === "answer") one.resolve(CHANGED);
        else one.reject(new LedgerError(503, null));
      waiting = [];
      await settled();
    },
  };
}

/** The three saves and the read of the entry go through the real client; the page is made up. */
function realApi(reads: ReturnType<typeof pageReads>): CashApi {
  return fakeApi({
    read: reads.read,
    moveMoney: cashApi.moveMoney,
    ownerMoney: cashApi.ownerMoney,
    topUp: cashApi.topUp,
    entryOf: cashApi.entryOf,
  });
}

/** Shows the page. The function it returns leaves the page and comes back, which reads it again. */
function showToReturn(api: CashApi): () => void {
  const page = (active: boolean) => (
    <BankCashPage
      active={active}
      api={api}
      capabilities={null}
      language="en"
      propertyId="prop-1"
    />
  );
  const { rerender } = render(page(true));
  return () => {
    rerender(page(false));
    rerender(page(true));
  };
}

/** "on", "off" or "not there". */
function buttonState(name: string, inDialog = false): string {
  const place = inDialog ? screen.queryByRole("dialog") : document.body;
  const button =
    place === null
      ? null
      : within(place).queryByRole<HTMLButtonElement>("button", { name });
  if (button === null) return "not there";
  return button.disabled ? "off" : "on";
}

function openersState(): string {
  return OPENERS.map((name) => buttonState(name)).join(", ");
}

/** Presses the button when it is there; the checks after it name what is wrong. */
async function pressIfThere(name: string, inDialog = false): Promise<void> {
  const place = inDialog ? screen.queryByRole("dialog") : document.body;
  const button =
    place === null ? null : within(place).queryByRole("button", { name });
  if (button === null) return;
  fireEvent.click(button);
  await settled();
}

async function openDialog(save: MoneySave): Promise<void> {
  await press(save.opener);
  save.fill(await screen.findByRole("dialog"));
}

/** Presses the send button, and waits until nothing runs: Cancel is off only while a save runs. */
async function sendAndFinish(save: MoneySave): Promise<void> {
  await pressIfThere(save.send, true);
  await waitFor(() => {
    expect(
      buttonState("Cancel", true),
      `${save.name}: the save does not end`,
    ).not.toBe("off");
  });
}

/** A browser moves the focus to the button that is pressed; `fireEvent.click` does not. */
function focusPressed(event: Event): void {
  if (event.target instanceof Element) event.target.closest("button")?.focus();
}

/** "kept", or "lost": nothing has the focus, or a button that is off, which a browser drops. */
function focusState(): string {
  const place = document.activeElement;
  if (place === null || place === document.body) return "lost";
  return place instanceof HTMLButtonElement && place.disabled ? "lost" : "kept";
}

function balanceShown(): string {
  if (screen.queryByText(OLD_BALANCE) !== null) return "the old ones";
  return screen.queryByText(NEW_BALANCE) === null ? "none" : "the new ones";
}

describe("The key of a money save (DL-397)", () => {
  beforeEach(() => {
    signIn();
    document.addEventListener("click", focusPressed, true);
  });

  afterEach(() => {
    document.removeEventListener("click", focusPressed, true);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("TEST-FE-2854 (UX-45, DL-397) Fund transfer, Owner's capital and drawings and Top up petty cash through the real client: each dialog sends one key; after no clear answer the second press sends the same key and the same input and is saved; a new dialog sends another key; after each other answer the dialog says what is true, and its button is on only where a press can help", async () => {
    const { state, report } = faultList();

    // 1. No clear answer, the same button again, and then a new dialog on the same page.
    for (const save of MONEY_SAVES) {
      const measure = state(save.name);
      let answer: Answer = lost;
      const sent = keptSaves(
        () => answer,
        () => entryRead,
      );
      cleanup();
      show(realApi(pageReads()));
      await openDialog(save);
      await sendAndFinish(save);
      measure("the key of the first press", keyForm(sent[0]), "a UUID");
      measure(
        "the dialog after no clear answer",
        dialogState(),
        `open: ${SAME_BUTTON}`,
      );
      measure(
        "its button after no clear answer",
        buttonState(save.send, true),
        "on",
      );
      answer = recorded;
      await sendAndFinish(save);
      measure("the times it was sent", String(sent.length), "2");
      measure(
        "the key of the second press",
        keyBeside(sent[1], sent[0]),
        "the same key",
      );
      measure(
        "the input of the second press",
        inputBeside(sent[1], sent[0]),
        "the same input",
      );
      measure("the dialog after the second press", dialogState(), "closed");
      measure("the saved message", savedMessage(), save.saved("JE260570"));
      await pressIfThere("Cancel", true);
      await openDialog(save);
      await sendAndFinish(save);
      measure(
        "the key of a new dialog",
        keyBeside(sent[2], sent[0]),
        "another key",
      );
    }
    report("The same button again after no clear answer");

    // 2. What the dialog says after the last of its presses, and its button.
    const rows: [
      name: string,
      presses: Answer[],
      says: string,
      button: "on" | "off",
    ][] = [
      ["refused at the first press (422)", [monthClosed], CLOSED_MONTH, "on"],
      ["signed out at the first press (401)", [signedOut], NOT_SAVED, "on"],
      [
        "no right at the first press (403)",
        [plain403],
        "You do not have permission to do this.",
        "on",
      ],
      [
        "refused at both presses (422)",
        [monthClosed, monthClosed],
        CLOSED_MONTH,
        "on",
      ],
      ["a reused key at the first press", [reusedKey], EARLIER_SAVED, "off"],
      [
        "no clear answer, then a 422 of the Ledger",
        [lost, monthClosed],
        CLOSED_MONTH,
        "on",
      ],
      ["no clear answer, then a 401", [lost, signedOut], NOT_KNOWN, "off"],
      ["no clear answer, then a plain 403", [lost, plain403], NOT_KNOWN, "off"],
      [
        "no clear answer, then a 422 for a bad body",
        [lost, badBody],
        NOT_KNOWN,
        "off",
      ],
      ["no clear answer, then a 503", [lost, notReady], SAME_BUTTON, "on"],
    ];
    // DL-411: only a transfer with riel can be far from the riel rate of its day.
    const rielRows: typeof rows = [
      ["far from the rate at the first press", [rateFar], RATE_FAR, "on"],
      [
        "no clear answer, then far from the rate",
        [lost, rateFar],
        RATE_FAR,
        "on",
      ],
    ];
    for (const save of MONEY_SAVES)
      for (const [name, presses, says, button] of save === RIEL_TRANSFER
        ? [...rows, ...rielRows]
        : rows) {
        const measure = state(`${save.name}, ${name}`);
        let answer: Answer = lost;
        const sent = keptSaves(
          () => answer,
          () => entryRead,
        );
        cleanup();
        show(realApi(pageReads()));
        await openDialog(save);
        for (const press of presses) {
          answer = press;
          await sendAndFinish(save);
        }
        measure("the dialog", dialogState(), `open: ${says}`);
        measure("its button", buttonState(save.send, true), button);
        measure(
          "the times it was sent",
          String(sent.length),
          String(presses.length),
        );
        measure(
          "the key of the last press",
          keyBeside(sent[presses.length - 1], sent[0]),
          "the same key",
        );
        measure("the saved message", savedMessage(), "not shown");
      }
    report("Each answer to a press");

    // 3. The first try was stored, and the second press sends something else with its key.
    for (const save of MONEY_SAVES) {
      const measure = state(`${save.name}, changed after no clear answer`);
      let answer: Answer = lost;
      const sent = keptSaves(
        () => answer,
        () => entryRead,
      );
      cleanup();
      show(realApi(pageReads()));
      await openDialog(save);
      await sendAndFinish(save);
      type(screen.getByRole("dialog"), ...save.other);
      answer = reusedKey;
      await sendAndFinish(save);
      measure(
        "the input of the second press",
        inputBeside(sent[1], sent[0]),
        "another input",
      );
      measure(
        "the key of the second press",
        keyBeside(sent[1], sent[0]),
        "the same key",
      );
      measure("the dialog", dialogState(), `open: ${EARLIER_SAVED}`);
      measure("its button", buttonState(save.send, true), "off");
      measure("the saved message", savedMessage(), "not shown");
    }
    report("A changed field after no clear answer");
  });

  it("TEST-FE-2856 (UX-42, UX-45, DL-397) Fund transfer, Owner's capital and drawings and Top up petty cash: a saved record whose entry cannot be read is said to be saved; Cancel after no clear answer takes the old balances away and reads the page again, with the three buttons off and the focus kept; the three buttons are also off while the page is read again after a save, after a change of month and on coming back to the page, and a dialog opened after that read has the new balances; a read of the page, or a bank match or a cash count that is saved, while a dialog is open never takes the dialog away and never changes what it sends", async () => {
    const { state, report } = faultList();

    // 1. The record is saved, and the read of its entry number fails.
    for (const save of MONEY_SAVES)
      for (const [how, entry] of [
        ["no answer", lost],
        ["401", signedOut],
        ["404", refuses(404, "Not found", "NOT_FOUND")],
        ["503", notReady],
      ] as const) {
        const measure = state(
          `${save.name}, the entry could not be read (${how})`,
        );
        const sent = keptSaves(
          () => recorded,
          () => entry,
        );
        const reads = pageReads();
        cleanup();
        show(realApi(reads));
        await openDialog(save);
        reads.hold();
        await sendAndFinish(save);
        measure("the dialog", dialogState(), "closed");
        measure(
          "the saved message",
          savedMessage(),
          `${save.saved("—")} ${UNREAD}`,
        );
        measure("the times it was sent", String(sent.length), "1");
        measure("the reads of the page after it", reads.count(), "1");
      }
    report("A saved record whose entry could not be read");

    // 2. Cancel or Escape, and what the page does after it.
    const close = async (
      save: MoneySave,
      how: string,
      presses: Answer[],
      known: boolean,
      key: "Cancel" | "Escape" = "Cancel",
    ) => {
      const measure = state(`${save.name}, ${key} after ${how}`);
      let answer: Answer = lost;
      keptSaves(
        () => answer,
        () => entryRead,
      );
      const reads = pageReads();
      cleanup();
      show(realApi(reads));
      await openDialog(save);
      for (const press of presses) {
        answer = press;
        await sendAndFinish(save);
      }
      reads.hold();
      if (key === "Cancel") await pressIfThere("Cancel", true);
      else {
        fireEvent.keyDown(document, { key: "Escape" });
        await settled();
      }
      measure("the dialog", dialogState(), "closed");
      measure("the reads of the page", reads.count(), known ? "0" : "1");
      measure(
        "the balances while the page is read",
        balanceShown(),
        known ? "the old ones" : "none",
      );
      measure(
        "the three buttons while the page is read",
        openersState(),
        known ? "on, on, on" : "off, off, off",
      );
      measure("the focus while the page is read", focusState(), "kept");
      if (known) return;
      await reads.settle("fail");
      measure(
        "the three buttons after the read failed",
        openersState(),
        "off, off, off",
      );
      measure("the focus after the read failed", focusState(), "kept");
      await pressIfThere("Try again");
      await reads.settle("answer");
      measure(
        "the balances when the page is read",
        balanceShown(),
        "the new ones",
      );
      measure(
        "the three buttons when the page is read",
        openersState(),
        "on, on, on",
      );
      measure("the dialog when the page is read", dialogState(), "closed");
    };
    for (const save of MONEY_SAVES) {
      await close(save, "no clear answer", [lost], false);
      await close(save, "a reused key", [reusedKey], false);
      await close(
        save,
        "no clear answer and then a refusal of the Ledger",
        [lost, monthClosed],
        false,
      );
      await close(save, "a refusal (422)", [monthClosed], true);
    }
    await close(TRANSFER, "no clear answer", [lost], false, "Escape");
    report("The page after the dialog is closed");

    // 3. After a save the page still shows its old balances while it reads them again. No dialog can
    // be opened with them; one opened after the read has the new ones.
    const withNewBalances: [
      save: MoneySave,
      pressSend: boolean,
      says: string,
    ][] = [
      [TRANSFER, true, "The From account does not have enough funds."],
      [RIEL_TRANSFER, false, "Book value of this riel: $51.25."],
      // A contribution works with no balance, so its dialog only has to open.
      [CAPITAL, false, "Capital contribution"],
      [DRAWING, true, "The From account does not have enough funds."],
      [TOP_UP, false, "In petty cash now $190.00."],
    ];
    for (const [save, pressSend, says] of withNewBalances) {
      const measure = state(`${save.name}, after it is saved`);
      const sent = keptSaves(
        () => recorded,
        () => entryRead,
      );
      const reads = pageReads();
      cleanup();
      show(realApi(reads));
      await openDialog(save);
      reads.hold();
      await sendAndFinish(save);
      measure("the dialog", dialogState(), "closed");
      measure("the saved message", savedMessage(), save.saved("JE260570"));
      measure("the reads of the page", reads.count(), "1");
      measure(
        "the three buttons while the page is read",
        openersState(),
        "off, off, off",
      );
      measure("the focus while the page is read", focusState(), "kept");
      await reads.settle("answer");
      measure(
        "the balances when the page is read",
        balanceShown(),
        "the new ones",
      );
      measure(
        "the three buttons when the page is read",
        openersState(),
        "on, on, on",
      );
      measure("the focus when the page is read", focusState(), "kept");
      await openDialog(save);
      if (pressSend) await pressIfThere(save.send, true);
      const text = screen.queryByRole("dialog")?.textContent ?? "closed";
      measure(
        "a dialog opened when the page is read",
        text.includes(says) ? says : text,
        says,
      );
      measure("the times it was sent", String(sent.length), "1");
    }
    for (const how of ["a change of month", "coming back to the page"]) {
      const measure = state(`The page after ${how}`);
      const reads = pageReads();
      cleanup();
      const comeBack = showToReturn(realApi(reads));
      await settled();
      reads.hold();
      if (how === "a change of month")
        fireEvent.change(screen.getByLabelText("Month"), {
          target: { value: "2026-09-01" },
        });
      else comeBack();
      await settled();
      measure("the reads of the page", reads.count(), "1");
      measure(
        "the three buttons while the page is read",
        openersState(),
        "off, off, off",
      );
      await reads.settle("answer");
      measure(
        "the three buttons when the page is read",
        openersState(),
        "on, on, on",
      );
    }
    report("The three buttons while the page is read again");

    // 4. A bank match or a cash count was still being saved when the dialog was opened.
    for (const save of MONEY_SAVES)
      for (const [name, message] of [
        ["a bank match", "Bank reconciled for October 2026."],
        ["a cash count", "Cash count saved for October 2026."],
      ] as const) {
        const measure = state(`${save.name}, ${name} is saved meanwhile`);
        let finish: () => void = () => undefined;
        const finished = new Promise<void>((resolve) => {
          finish = resolve;
        });
        let answer: Answer = lost;
        const sent = keptSaves(
          () => answer,
          () => entryRead,
        );
        const reads = pageReads();
        cleanup();
        show({
          ...realApi(reads),
          matchBank: () => finished.then(() => "match-1"),
          countCash: () =>
            finished.then(() => ({ id: "count-1", waiting: false })),
        });
        if (name === "a bank match") await press("Mark as reconciled");
        else {
          await openTab("Cash count");
          type(document.body, "Counted 1010", "500.00");
          type(document.body, "Counted 1011", "410,000");
          await press("Save count");
        }
        await openDialog(save);
        await sendAndFinish(save);
        measure(
          "the dialog before it is saved",
          dialogState(),
          `open: ${SAME_BUTTON}`,
        );
        reads.hold();
        finish();
        await settled();
        measure("the message of the page", savedMessage(), message);
        measure("the reads of the page", reads.count(), "1");
        measure(
          "the dialog while the page is read",
          dialogState(),
          `open: ${SAME_BUTTON}`,
        );
        await reads.settle("answer");
        measure(
          "the dialog when the page is read",
          dialogState(),
          `open: ${SAME_BUTTON}`,
        );
        answer = recorded;
        await sendAndFinish(save);
        measure("the times it was sent", String(sent.length), "2");
        measure(
          "the key of the next press",
          keyBeside(sent[1], sent[0]),
          "the same key",
        );
        measure(
          "the input of the next press",
          inputBeside(sent[1], sent[0]),
          "the same input",
        );
        measure("the dialog after the next press", dialogState(), "closed");
        measure("the saved message", savedMessage(), save.saved("JE260570"));
      }
    report("A bank match or a cash count saved while the dialog is open");

    // 5. The person leaves the page and comes back while the dialog is open, so the page is read.
    for (const save of MONEY_SAVES)
      for (const how of ["answer", "fail"] as const)
        for (const running of [false, true]) {
          const measure = state(
            `${save.name}, the page ${how === "answer" ? "gets new balances and a new rate" : "cannot be read"} ${running ? "while a save is running that then gets no clear answer" : "after no clear answer"}`,
          );
          let lose: () => void = () => undefined;
          let answer: Answer = running
            ? () =>
                new Promise<Response>((_resolve, reject) => {
                  lose = () => {
                    reject(new TypeError("Failed to fetch"));
                  };
                })
            : lost;
          const sent = keptSaves(
            () => answer,
            () => entryRead,
          );
          const reads = pageReads();
          cleanup();
          const comeBack = showToReturn(realApi(reads));
          await openDialog(save);
          reads.hold();
          comeBack();
          await pressIfThere(save.send, true);
          measure("the reads of the page", reads.count(), "1");
          await reads.settle(how);
          if (running) {
            measure(
              "the dialog while the save is running",
              dialogState(),
              "open",
            );
            lose();
            await settled();
          }
          measure("the dialog", dialogState(), `open: ${SAME_BUTTON}`);
          measure("its button", buttonState(save.send, true), "on");
          answer = recorded;
          await sendAndFinish(save);
          measure("the times it was sent", String(sent.length), "2");
          measure(
            "the key of the second press",
            keyBeside(sent[1], sent[0]),
            "the same key",
          );
          measure(
            "the input of the second press",
            inputBeside(sent[1], sent[0]),
            "the same input",
          );
          measure("the dialog after the second press", dialogState(), "closed");
          measure("the saved message", savedMessage(), save.saved("JE260570"));
        }
    report("A read of the page while the dialog is open");
  });
});

describe("Ledger design 2 (DL-342)", () => {
  it("TEST-FE-2616 shows the bank's sum as a list of values, a 44 px tick box and Open Expenses as a button", async () => {
    show(fakeApi());
    const box = await screen.findByRole("checkbox", {
      name: "Not on the statement yet: JE260563",
    });
    // The tick box's label is its pressable area (44 × 44 px in the app's styles).
    expect(box.closest("label")).toHaveClass("bc-tickbox");
    expect(screen.getAllByRole("table")).toHaveLength(1);
    // One bank account: no account list.
    expect(screen.queryByLabelText("Bank account")).toBeNull();
    const sum = screen.getByText("Adjusted book balance").closest("dl");
    expect(sum).toHaveClass("ui-kv");
    expect(screen.getByRole("link", { name: "Open Expenses" })).toHaveClass(
      "ui-btn",
    );
  });
});

/* ---------- DL-374: a big cash count difference waits for the Owner ---------- */

function countHold(extra: Partial<CountHold>): CountHold {
  return {
    id: "ch-1",
    counted_on: "2026-10-31",
    account_code: "1010",
    account_name: "Cash on hand (USD)",
    account_name_km: null,
    counted_cents: 48_600,
    book_cents: 50_000,
    difference_cents: -1_400,
    counted_riel: null,
    reason: "Change given to a guest, receipt lost",
    limit_cents: 500,
    created_at: "2026-11-01T09:00:00+07:00",
    created_by_name: "Chan Sophea",
    status: "WAITING",
    decision_note: null,
    decided_at: null,
    decided_by_name: null,
    ...extra,
  };
}

const MANAGER = new Set([
  "ledger.read",
  "ledger.cash_count",
  "ledger.reconcile",
]);

describe("Big cash count differences wait for the Owner (DL-374)", () => {
  it("TEST-FE-2698 above the $5.00 limit the Manager's count says the difference waits, and the save says which account waits", async () => {
    const countCash = vi
      .fn<CashApi["countCash"]>()
      .mockResolvedValueOnce({ id: "ch-9", waiting: true })
      .mockResolvedValueOnce({ id: "count-2", waiting: false });
    const api = fakeApi({ countCash });
    show(api, MANAGER);
    await openTab("Cash count");
    fireEvent.change(screen.getByLabelText("Counted 1011"), {
      target: { value: "410,000" },
    });
    fireEvent.change(screen.getByLabelText("Counted 1010"), {
      target: { value: "495.00" },
    });
    expect(screen.queryByText(/waits for the Owner/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Counted 1010"), {
      target: { value: "486.00" },
    });
    expect(
      screen.getByText(
        "The difference waits for the Owner. Month-end close waits too.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Above the $5.00 limit.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Reason for any difference"), {
      target: { value: "$14 short" },
    });
    await press("Save count");
    expect(
      await screen.findByText(
        "Cash count for October 2026 saved. The difference of 1010 waits for the Owner.",
      ),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2699 the Owner's own count above the limit shows no waiting note", async () => {
    show(fakeApi());
    await openTab("Cash count");
    fireEvent.change(screen.getByLabelText("Counted 1010"), {
      target: { value: "300.00" },
    });
    expect(screen.queryByText(/waits for the Owner/)).toBeNull();
  });

  it("TEST-FE-2700 a waiting count shows on the page and in the count; the Manager cannot decide it", async () => {
    show(
      fakeApi({ countHolds: vi.fn(() => Promise.resolve([countHold({})])) }),
      MANAGER,
    );
    const card = await screen.findByRole("region", {
      name: "Cash counts waiting for the Owner",
    });
    expect(card).toHaveTextContent(
      "31/10/2026 · books $500.00 · counted $486.00 · difference -$14.00",
    );
    expect(card).toHaveTextContent(
      "Reason: Change given to a guest, receipt lost. Counted by Chan Sophea.",
    );
    expect(card).toHaveTextContent("Only the Owner approves or refuses.");
    expect(
      screen.queryByRole("button", { name: "Approve: post to 6180" }),
    ).toBeNull();
    await openTab("Cash count");
    // 1010 waits, so only 1011 can be counted now.
    expect(screen.queryByLabelText("Counted 1010")).toBeNull();
    expect(screen.getByLabelText("Counted 1011")).toBeInTheDocument();
    expect(screen.getAllByText("Waiting for the Owner").length).toBeGreaterThan(
      0,
    );
  });

  it("TEST-FE-2701 the Owner approves a waiting count, or refuses it only with a reason so it is counted again", async () => {
    const decideCountHold = vi.fn(() => Promise.resolve("count-3"));
    const api = fakeApi({
      countHolds: vi.fn(() => Promise.resolve([countHold({})])),
      decideCountHold,
    });
    show(api);
    await press("Refuse: count again");
    const dialog = await screen.findByRole("dialog", {
      name: "Refuse the count of 1010",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Refuse: count again" }),
    );
    expect(within(dialog).getByText("Enter a reason.")).toBeInTheDocument();
    expect(decideCountHold).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "Count again with me" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Refuse: count again" }),
    );
    expect(
      await screen.findByText("Refused. Count 1010 again."),
    ).toBeInTheDocument();
    expect(decideCountHold).toHaveBeenCalledWith(
      "prop-1",
      "ch-1",
      false,
      "Count again with me",
    );
    await press("Approve: post to 6180");
    expect(
      await screen.findByText(
        "Approved. The difference is posted to 6180 Cash short or over.",
      ),
    ).toBeInTheDocument();
    expect(decideCountHold).toHaveBeenLastCalledWith(
      "prop-1",
      "ch-1",
      true,
      null,
    );
  });

  it("TEST-FE-2702 after a refusal the count form says who refused and why", async () => {
    show(
      fakeApi({
        countHolds: vi.fn(() =>
          Promise.resolve([
            countHold({
              status: "REFUSED",
              decision_note: "Count again with me",
              decided_by_name: "Sok Chenda",
              decided_at: "2026-11-01T10:00:00+07:00",
            }),
          ]),
        ),
      }),
      MANAGER,
    );
    await openTab("Cash count");
    expect(
      await screen.findByText(
        "The last count was refused by Sok Chenda: Count again with me. Count again.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Counted 1010")).toBeInTheDocument();
  });
});

/* ---------- UX-45: a cash count that is saved in part ---------- */

/** The made-up reason of the server for one account it refuses. */
const CASH_REFUSED = "The cash was moved while it was counted";

/** The sentence before the failure when some accounts of the count are saved. */
function savedPart(accounts: string): string {
  return `Saved: ${accounts}. Save count now sends only the other accounts.`;
}

/** What the first try of an account gets from the made-up server. */
type FirstTry = "refused" | "no clear answer";

/**
 * A made-up server for the cash count. Like app.gl_count_cash, it keeps the accounts counted this
 * month and refuses a repeat with 409: "already counted" for a count that posted, "waits for the
 * Owner" for one that waits. An account in `first` is refused at its first try, or gets no clear
 * answer while the server records it. `sent` holds the code of each account that was sent.
 */
function countServer(
  first: Partial<Record<string, FirstTry>>,
  waits: readonly string[],
) {
  const counted = new Map<string, boolean>();
  const tried = new Set<string>();
  const sent: string[] = [];
  const countCash = vi.fn<CashApi["countCash"]>((_propertyId, body) => {
    const code = body.account_code;
    sent.push(code);
    const waiting = counted.get(code);
    if (waiting !== undefined)
      return Promise.reject(
        new LedgerError(
          409,
          waiting
            ? `A count of account ${code} waits for the Owner`
            : `Account ${code} is already counted for this month`,
          "LEDGER_MONEY_CONFLICT",
        ),
      );
    const answer = tried.has(code) ? undefined : first[code];
    tried.add(code);
    if (answer === "refused")
      return Promise.reject(
        new LedgerError(409, CASH_REFUSED, "LEDGER_MONEY_CONFLICT"),
      );
    counted.set(code, waits.includes(code));
    if (answer === "no clear answer") return Promise.reject(new LedgerError());
    return Promise.resolve({
      id: `count-${code}`,
      waiting: waits.includes(code),
    });
  });
  return { countCash, sent };
}

/** The red message of the cash count form, or the saved message of the page when it has none. */
function countMessage(): string {
  const alert = screen
    .queryByRole("button", { name: "Save count" })
    ?.closest("form")
    ?.querySelector('[role="alert"]');
  return alert?.textContent.trim() ?? savedMessage();
}

/** "a box" while the account can be typed in; else the amount and the chip of its count. */
function countCell(code: string): string {
  if (document.getElementById(`cc-${code}`) !== null) return "a box";
  const row = [
    ...document.querySelectorAll<HTMLTableRowElement>("tbody tr"),
  ].find(
    (each) => each.cells.item(0)?.textContent.startsWith(`${code} ·`) === true,
  );
  const cell = row?.cells.item(2) ?? null;
  if (cell === null) return "no row";
  const amount = cell.querySelector(".ui-num")?.textContent ?? "no amount";
  const chip = cell.querySelector(".ui-chip")?.textContent ?? "no chip";
  return `${amount}, ${chip}`;
}

describe("A cash count that is saved in part (UX-45)", () => {
  it("TEST-FE-2880 (UX-45, DL-374, DL-395) the cash count saves one account at a time: when a later account is refused or gets no clear answer, the message names the accounts already saved, they show as counted or waiting with no box, and the next press sends only the others; a refusal of the first account says only the refusal", async () => {
    const { state, report } = faultList();
    const cases: {
      name: string;
      first: Partial<Record<string, FirstTry>>;
      manager: boolean;
      counted: string;
      message: string;
      cell: string;
      sent: string;
      next: string;
    }[] = [
      {
        name: "1010 posts and 1011 is refused",
        first: { "1011": "refused" },
        manager: false,
        counted: "499.00",
        message: `${savedPart("1010")} This could not be completed: ${CASH_REFUSED}`,
        cell: "$499.00, Counted",
        sent: "1011",
        next: "Cash count saved for October 2026.",
      },
      {
        name: "As the Manager, 1010 waits for the Owner and 1011 is refused",
        first: { "1011": "refused" },
        manager: true,
        counted: "486.00",
        message: `${savedPart("1010 (Waiting for the Owner)")} This could not be completed: ${CASH_REFUSED}`,
        cell: "$486.00, Waiting for the Owner",
        sent: "1011",
        next: "Cash count for October 2026 saved. The difference of 1010 waits for the Owner.",
      },
      {
        name: "1010 posts and 1011 gets no clear answer while the server records it",
        first: { "1011": "no clear answer" },
        manager: false,
        counted: "499.00",
        message: `${savedPart("1010")} ${NOT_KNOWN}`,
        cell: "$499.00, Counted",
        sent: "1011",
        next: `${savedPart("1010")} ${NOT_KNOWN} This could not be completed: Account 1011 is already counted for this month`,
      },
      {
        name: "1010 is refused at the first press",
        first: { "1010": "refused" },
        manager: false,
        counted: "499.00",
        message: `This could not be completed: ${CASH_REFUSED}`,
        cell: "a box",
        sent: "1010, 1011",
        next: "Cash count saved for October 2026.",
      },
    ];
    for (const each of cases) {
      const measure = state(each.name);
      const server = countServer(each.first, each.manager ? ["1010"] : []);
      cleanup();
      show(
        fakeApi({ countCash: server.countCash }),
        each.manager ? MANAGER : null,
      );
      await openTab("Cash count");
      type(document.body, "Counted 1010", each.counted);
      type(document.body, "Counted 1011", "410,000");
      type(document.body, "Reason for any difference", "Short at the till");
      await press("Save count");
      await settled();
      measure(
        "the message after the first press",
        countMessage(),
        each.message,
      );
      measure(
        "the count of 1010 after the first press",
        countCell("1010"),
        each.cell,
      );
      const before = server.sent.length;
      await press("Save count");
      await settled();
      await settled();
      const again = server.sent.slice(before);
      measure(
        "the accounts sent at the second press",
        again.length === 0 ? "nothing" : again.join(", "),
        each.sent,
      );
      measure("the message after the second press", countMessage(), each.next);
    }
    report("A cash count that is saved in part");
  });
});

/* ---------- UX-45: the waiting cash counts while they are not known ---------- */

/** The sentence where the waiting cash counts go when their read failed. */
const CX_FAILED =
  "The cash counts that wait for the Owner could not be loaded. Try again.";

/**
 * The notes of the page outside its Bank and cash card, a dialog and the saved message: where the
 * waiting cash counts go. "none" when there is none.
 */
function holdsNote(): string {
  const notes = [...document.querySelectorAll('[role="status"]')]
    .filter(
      (each) =>
        each.closest('.bc-work, [role="dialog"], .ui-notice.ok') === null,
    )
    .map((each) => (each.querySelector("p") ?? each).textContent.trim());
  return notes.length === 0 ? "none" : notes.join(" | ");
}

/** The accounts the cash count offers a box for, or "none". */
function countBoxes(): string {
  const codes = DATA.cash
    .map((account) => account.code)
    .filter((code) => document.getElementById(`cc-${code}`) !== null);
  return codes.length === 0 ? "none" : codes.join(", ");
}

function holdsCard(): string {
  return screen.queryByRole("region", {
    name: "Cash counts waiting for the Owner",
  }) === null
    ? "not shown"
    : "shown";
}

describe("The waiting cash counts while they are not known (UX-45)", () => {
  beforeEach(() => {
    document.addEventListener("click", focusPressed, true);
  });

  afterEach(() => {
    document.removeEventListener("click", focusPressed, true);
  });

  it("TEST-FE-2882 (UX-45, DL-374, DL-395) Bank and cash: while the cash counts that wait for the Owner are being read, or when their read fails (at first, after a saved count, or after Cancel in Refuse a waiting count after no clear answer), the page says so where their card goes, with Try again, and the cash count offers no box; when the read works the card is back and only an account with no waiting count has a box", async () => {
    const { state, report } = faultList();
    const NOTE = "the note where the waiting counts go";
    const BOXES = "the boxes of the cash count";
    // 1010 waits for the Owner, so only 1011 may be counted.
    const waiting = [countHold({})];
    const failure = () => Promise.reject(new LedgerError(503, null));

    // 1. The first read fails, and Try again reads the waiting counts.
    {
      const measure = state("the first read fails");
      const countHolds = vi
        .fn<CashApi["countHolds"]>()
        .mockImplementationOnce(failure)
        .mockResolvedValue(waiting);
      cleanup();
      show(fakeApi({ countHolds }), MANAGER);
      await openTab("Cash count");
      await settled();
      measure(NOTE, holdsNote(), CX_FAILED);
      measure(BOXES, countBoxes(), "none");
      measure("its Try again", buttonState("Try again"), "on");
      await pressIfThere("Try again");
      await settled();
      measure("the waiting counts card after Try again", holdsCard(), "shown");
      measure("the boxes after Try again", countBoxes(), "1011");
      measure("the focus after Try again", focusState(), "kept");
    }

    // 2. The read is still running, and then it answers.
    {
      const measure = state("the read is still running");
      let release: (holds: CountHold[]) => void = () => undefined;
      const countHolds = vi.fn<CashApi["countHolds"]>(
        () =>
          new Promise<CountHold[]>((resolve) => {
            release = resolve;
          }),
      );
      cleanup();
      show(fakeApi({ countHolds }), MANAGER);
      await openTab("Cash count");
      await settled();
      measure(NOTE, holdsNote(), "Loading…");
      measure(BOXES, countBoxes(), "none");
      release(waiting);
      await settled();
      measure("the boxes when the read answers", countBoxes(), "1011");
    }

    // 3. A count is saved, and the read of the waiting counts after it fails.
    {
      const measure = state("a saved count, and the read after it fails");
      const countHolds = vi
        .fn<CashApi["countHolds"]>()
        .mockResolvedValueOnce(waiting)
        .mockImplementation(failure);
      cleanup();
      show(fakeApi({ countHolds }), MANAGER);
      await openTab("Cash count");
      await settled();
      type(document.body, "Counted 1011", "410,000");
      await press("Save count");
      await settled();
      measure(
        "the saved message",
        savedMessage(),
        "Cash count saved for October 2026.",
      );
      measure(NOTE, holdsNote(), CX_FAILED);
      measure(BOXES, countBoxes(), "none");
    }

    // 4. Cancel in Refuse a waiting count after no clear answer, and the read after it fails.
    {
      const measure = state(
        "Cancel in Refuse a waiting count after no clear answer, and the read after it fails",
      );
      const countHolds = vi
        .fn<CashApi["countHolds"]>()
        .mockResolvedValueOnce(waiting)
        .mockImplementation(failure);
      const decideCountHold = vi.fn<CashApi["decideCountHold"]>(() =>
        Promise.reject(new LedgerError()),
      );
      cleanup();
      show(fakeApi({ countHolds, decideCountHold }));
      await openTab("Cash count");
      await press("Refuse: count again");
      const dialog = await screen.findByRole("dialog", {
        name: "Refuse the count of 1010",
      });
      type(dialog, /^Reason/, "Count again with me");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Refuse: count again" }),
      );
      await settled();
      await pressIfThere("Cancel", true);
      await settled();
      await openTab("Cash count");
      await settled();
      measure("the dialog after Cancel", dialogState(), "closed");
      measure(NOTE, holdsNote(), CX_FAILED);
      measure(BOXES, countBoxes(), "none");
    }
    report("The waiting cash counts while they are read");
  });
});
