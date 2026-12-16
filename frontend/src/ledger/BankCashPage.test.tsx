import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BankCashPage } from "./BankCashPage";
import type { BankCash, CashApi, CountHold } from "./cashClient";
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
    expect(
      screen.getByText("Type what you counted in every box."),
    ).toBeInTheDocument();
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
    expect(api.moveMoney).toHaveBeenCalledWith("prop-1", {
      moved_on: "2026-11-03",
      from_code: "1010",
      to_code: "1020",
      amount_cents: 30_000,
      received_cents: null,
      riel_amount_minor: null,
      exchange_rate_record_id: null,
    });
    expect(api.entryOf).toHaveBeenCalledWith("prop-1", "money-move", "move-1");
  });

  it("TEST-FE-2819 (UX-45) Bank and cash: a transfer with no clear answer, and a saved transfer whose entry number cannot be read, say it is not known if this was saved, never that it was not saved", async () => {
    const NOT_KNOWN =
      "The app did not get a clear answer, so it is not known if this was saved. Reload the page and check before you try again.";
    const cases: [string, Partial<CashApi>][] = [];
    for (const error of [new LedgerError(), new LedgerError(503, null)]) {
      const how = String(error.status ?? "no answer");
      cases.push(
        [
          `the transfer got no clear answer (${how})`,
          { moveMoney: vi.fn(() => Promise.reject(error)) },
        ],
        [
          `the transfer was saved and its entry number could not be read (${how})`,
          { entryOf: vi.fn(() => Promise.reject(error)) },
        ],
      );
    }
    for (const [name, extra] of cases) {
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
      const said = (await within(dialog).findByRole("alert")).textContent;
      const where = `Bank and cash, Fund transfer, ${name}`;
      expect
        .soft(
          said,
          `${where}: expected the dialog to say "${NOT_KNOWN}"; found "${said}"`,
        )
        .toBe(NOT_KNOWN);
      expect
        .soft(
          document.querySelector(".ui-notice.ok"),
          `${where}: expected no saved message`,
        )
        .toBeNull();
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
    await waitFor(() => {
      expect(api.moveMoney).toHaveBeenCalledWith("prop-1", {
        moved_on: "2026-11-03",
        from_code: "1011",
        to_code: "1020",
        amount_cents: 5_010,
        received_cents: 5_125,
        riel_amount_minor: 205_000,
        exchange_rate_record_id: "rate-1",
      });
    });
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
    expect(api.topUp).toHaveBeenCalledWith("prop-1", {
      topped_up_on: "2026-11-03",
      from_code: "1010",
      amount_cents: 4_450,
    });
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
    expect(api.ownerMoney).toHaveBeenCalledWith("prop-1", {
      direction: "OUT",
      moved_on: "2026-11-03",
      account_code: "1020",
      amount_cents: 10_000,
      note: "Owner's school fees",
    });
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
