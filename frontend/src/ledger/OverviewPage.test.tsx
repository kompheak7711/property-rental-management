import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { closeTop, PairedColumns } from "../reports/charts";
import { MENU, pageAllowed } from "../shell/navigation";
import type { BooksCheck, BooksCheckApi } from "./booksCheckClient";
import type { BankCash, CashApi } from "./cashClient";
import type { LedgerApi, Report } from "./ledgerClient";
import type { MonthEnd, MonthEndApi } from "./monthEndClient";
import type { OpeningApi, OpeningSheet } from "./openingClient";
import { compactMoney, LedgerOverviewPage } from "./OverviewPage";
import type { LedgerOverview, LedgerOverviewApi } from "./overviewClient";
import type {
  ExpenseRequest,
  SpendingApi,
  SpendingForm,
  SupplierBill,
} from "./spendingClient";

afterEach(() => {
  cleanup();
});

const OVERVIEW: LedgerOverview = {
  today: "2027-09-24",
  months: [
    ["2027-04-01", 2410000, 1790000],
    ["2027-05-01", 2365000, 1942000],
    ["2027-06-01", 2530000, 1805000],
    ["2027-07-01", 2488000, 2261000],
    ["2027-08-01", 2602000, 1833000],
    ["2027-09-01", 2148000, 2290500],
  ].map(([month, cashIn, cashOut]) => ({
    month: String(month),
    cash_in_cents: Number(cashIn),
    cash_out_cents: Number(cashOut),
  })),
  new_suppliers: [
    {
      id: "s-1",
      name: "Dara Plumbing",
      added_on: "2027-09-03",
      added_by_name: "Chan Dara",
      spent_cents: 12000,
    },
  ],
  todo: [
    { key: "new_suppliers", count: 1, total_cents: 12000, link: "expenses" },
    // A kind this screen does not know yet: left out (agreed with "Tighten ledger money controls").
    { key: "a_future_kind", count: 4, total_cents: 0, link: "journal" },
  ],
};

const OPENING_POSTED: OpeningSheet = {
  today: "2027-09-24",
  first_year: 2027,
  opening: {
    id: "o-1",
    start_date: "2027-01-01",
    status: "POSTED",
    entry_number: "JE270001",
    posted_by_name: "Owner",
    posted_at: "2027-01-02T03:00:00Z",
  },
  accounts: [],
  typed: [],
  assets: [],
  worked_out: [],
  posted: [],
  needs_check: 0,
};

const OPENING_DRAFT: OpeningSheet = {
  ...OPENING_POSTED,
  opening: {
    id: "o-1",
    start_date: "2027-01-01",
    status: "DRAFT",
    entry_number: null,
    posted_by_name: null,
    posted_at: null,
  },
};

function account(
  code: string,
  name: string,
  kind: string,
  balance: number,
): BankCash["money_accounts"][number] {
  return {
    code,
    name_en: name,
    name_km: null,
    cash_kind: kind,
    balance_cents: balance,
  };
}

function month(starts: string, matched: boolean): BankCash["months"][number] {
  return {
    id: `m-${starts}`,
    starts_on: starts,
    ends_on: `${starts.slice(0, 8)}${starts.slice(5, 7) === "08" ? "31" : "30"}`,
    status: matched ? "CLOSED" : "OPEN",
    matched,
    counted: matched,
  };
}

const CASH: BankCash = {
  today: "2027-09-24",
  cash_count_limit_cents: 500,
  months: [month("2027-08-01", true), month("2027-09-01", false)],
  month: null,
  rate: { id: "r-1", khr_per_usd: 4050 },
  petty: {
    code: "1030",
    float_cents: 20000,
    balance_cents: 18500,
    waiting: [],
  },
  riel: {
    code: "1011",
    held_riel: 2450000,
    book_cents: 60494,
    last_month_end: "2027-08-31",
    last_entry_number: null,
  },
  riel_bank: {
    code: "1021",
    held_riel: 8120000,
    book_cents: 200494,
    last_month_end: "2027-08-31",
    last_entry_number: null,
  },
  money_accounts: [
    account("1010", "Cash on hand (USD)", "CASH_USD", 124000),
    account("1020", "ABA Bank · USD account", "BANK", 1865240),
    account("1021", "ABA Bank · KHR account", "BANK_KHR", 200494),
  ],
  banks: [],
  cash: [
    {
      code: "1010",
      name_en: "Cash on hand (USD)",
      name_km: null,
      cash_kind: "CASH_USD",
      book_cents: 124000,
      count: {
        counted_on: "2027-09-23",
        counted_cents: 124000,
        book_cents: 124000,
        counted_riel: null,
        note: null,
        entry_number: null,
        by_name: "Chan Dara",
        at: "2027-09-23T10:00:00Z",
      },
    },
  ],
};

/** The made-up requests have no supplier. */
const NO_SUPPLIER = { supplier_id: null };

function request(
  number: string,
  status: ExpenseRequest["status"],
  late: boolean,
): ExpenseRequest {
  return {
    ...NO_SUPPLIER,
    id: number,
    request_number: number,
    kind: "REQUEST",
    status,
    requested_by: "a-1",
    requested_by_name: "Sok Vanna",
    account_code: "6050",
    account_name: "Repairs and maintenance",
    account_name_km: null,
    description: number === "ER270031" ? "Lift door repair" : "Water pump part",
    reason: "Broken",
    amount_cents: number === "ER270031" ? 24000 : 6500,
    original_currency: "USD",
    original_amount_minor: null,
    paid_how: "ADVANCE",
    paid_from_code: null,
    paid_from_name: null,
    paid_from_name_km: null,
    supplier_name: null,
    unit_number: null,
    spent_on: null,
    decided_at: null,
    decision_note: null,
    own_spending_note: null,
    void_reason: null,
    created_at: "2027-09-18T03:00:00Z",
    is_late: false,
    advance_late: late,
    owed_to_staff_cents: 0,
  };
}

function bill(
  number: string,
  supplier: string,
  due: string,
  left: number,
): SupplierBill {
  return {
    id: number,
    bill_number: number,
    status: "OPEN",
    supplier_name: supplier,
    supplier_reference: null,
    bill_date: "2027-09-01",
    due_date: due,
    amount_cents: left,
    still_to_pay_cents: left,
    account_code: null,
    account_name: null,
    account_name_km: null,
    entry_number: null,
    payments: [],
  };
}

const BILLS: SupplierBill[] = [
  bill("SB270045", "Bright Clean Supplies", "2027-09-30", 42000),
  bill("SB270043", "Sokha Hardware", "2027-09-20", 31000),
  bill("SB270046", "Mekong Water Pumps", "2027-10-05", 60000),
  { ...bill("SB270040", "Paid Ltd", "2027-09-01", 0), status: "PAID" },
];

const AGING: Report = {
  report: "customer-aging",
  title: "Customer debt aging",
  period: "As at today",
  state: "As at today",
  columns: [],
  rows: [
    { line: "account", customer_name: "Chhay Sophea", total: 46000 },
    {
      line: "total",
      customer_name: "Total",
      not_due: 486000,
      days_1_30: 83500,
      days_31_60: 30000,
      days_61_90: 0,
      over_90: 0,
      total: 599500,
    },
  ],
  check: { ok: true, text: "" },
};

function pnl(profit: number): Report {
  return {
    report: "profit-and-loss",
    title: "Profit and loss",
    period: "September 2027",
    state: "Open",
    columns: [],
    rows: [
      { line: "total", name: "Total income", this_month: 2148000 },
      {
        line: "total",
        name: "Profit (or loss)",
        this_month: profit,
        last_month: 1401660,
      },
    ],
    check: { ok: true, text: "" },
  };
}

const CLOSE: MonthEnd = {
  today: "2027-09-24",
  months: [
    {
      id: "p-07",
      starts_on: "2027-07-01",
      ends_on: "2027-07-31",
      status: "CLOSED",
      fiscal_year: 2027,
      closed_by_name: "Owner",
      closed_at: "2027-08-03T03:00:00Z",
    },
    {
      id: "p-08",
      starts_on: "2027-08-01",
      ends_on: "2027-08-31",
      status: "CLOSED",
      fiscal_year: 2027,
      closed_by_name: "Owner",
      closed_at: "2027-09-03T03:00:00Z",
    },
  ],
  years: [],
  month: {
    id: "p-09",
    starts_on: "2027-09-01",
    ends_on: "2027-09-30",
    status: "OPEN",
    fiscal_year: 2027,
    closed_by_name: null,
    closed_at: null,
  },
  checks: [],
  depreciation_entry: null,
  riel: null,
  riel_accounts: [],
};

const BOOKS: BooksCheck = {
  today: "2027-09-24",
  last_run: {
    run_on: "2027-09-23",
    started_at: "2027-09-23T16:00:00Z",
    finished_at: "2027-09-23T16:02:10Z",
    status: "DONE",
    why: null,
  },
  lines: [
    {
      key: "A",
      group: "FIX",
      kind: "NEEDS_CHECK",
      ref: null,
      amount_cents: null,
      since: null,
      details: {},
      ai_reason: null,
    },
    {
      key: "B",
      group: "CHECK",
      kind: "BILL_LATE",
      ref: null,
      amount_cents: null,
      since: null,
      details: {},
      ai_reason: null,
    },
    {
      key: "C",
      group: "INFO",
      kind: "BILL_DUE",
      ref: null,
      amount_cents: null,
      since: null,
      details: {},
      ai_reason: null,
    },
  ],
  checked: [],
};

const FORM = {
  today: "2027-09-24",
  expense_limit_cents: 10000,
} as unknown as SpendingForm;

interface Fakes {
  overview: LedgerOverviewApi;
  ledger: LedgerApi;
  cash: CashApi;
  close: MonthEndApi;
  spending: SpendingApi;
  opening: OpeningApi;
  books: BooksCheckApi;
}

function fakes(
  change: {
    overview?: LedgerOverview;
    opening?: OpeningSheet;
    cash?: BankCash;
    profit?: number;
    requests?: ExpenseRequest[];
    needs?: number;
    methodsSet?: boolean;
    form?: SpendingForm;
  } = {},
): Fakes {
  const needs = Array.from({ length: change.needs ?? 3 }, (_, index) => ({
    posting_key: `PAYMENT:${String(index)}`,
    source_type: "PAYMENT",
    source_id: String(index),
    event_date: "2027-09-24",
    problem: "No ledger account is set",
    first_seen_at: "2027-09-24T13:00:00Z",
    source_number: null,
    source_link: null,
  }));
  return {
    overview: {
      read: vi.fn(() => Promise.resolve(change.overview ?? OVERVIEW)),
    },
    ledger: {
      needsCheck: vi.fn(() => Promise.resolve(needs)),
      report: vi.fn((_: string, name: string) =>
        Promise.resolve(
          name === "customer-aging" ? AGING : pnl(change.profit ?? 1306500),
        ),
      ),
      methodAccounts: vi.fn(() =>
        Promise.resolve([
          {
            kind: "PAYMENT",
            method_id: "m-1",
            code: "CASH",
            name: "Cash",
            account_code: "1010",
            account_name: "Cash on hand (USD)",
            effective_from: "2027-01-01",
            riel_account_code: null,
            riel_account_name: null,
          },
          {
            kind: "PAYMENT",
            method_id: "m-2",
            code: "WING",
            name: "Wing transfer",
            account_code: change.methodsSet === true ? "1020" : null,
            account_name: null,
            effective_from: null,
            riel_account_code: null,
            riel_account_name: null,
          },
        ]),
      ),
    } as unknown as LedgerApi,
    cash: {
      read: vi.fn(() => Promise.resolve(change.cash ?? CASH)),
    } as unknown as CashApi,
    close: {
      read: vi.fn(() => Promise.resolve(CLOSE)),
    } as unknown as MonthEndApi,
    spending: {
      requests: vi.fn(() =>
        Promise.resolve(
          change.requests ?? [
            request("ER270031", "WAITING", false),
            request("ER270028", "PAID_OUT", true),
          ],
        ),
      ),
      bills: vi.fn(() => Promise.resolve(BILLS)),
      form: vi.fn(() => Promise.resolve(change.form ?? FORM)),
    } as unknown as SpendingApi,
    opening: {
      read: vi.fn(() => Promise.resolve(change.opening ?? OPENING_POSTED)),
    } as unknown as OpeningApi,
    books: {
      read: vi.fn(() => Promise.resolve(BOOKS)),
    } as unknown as BooksCheckApi,
  };
}

function show(
  api: Fakes,
  capabilities: ReadonlySet<string> | null = null,
  language: "en" | "km" = "en",
) {
  return render(
    <LedgerOverviewPage
      active
      api={api.overview}
      booksCheckApi={api.books}
      capabilities={capabilities}
      cashApi={api.cash}
      language={language}
      ledgerApi={api.ledger}
      monthEndApi={api.close}
      openingApi={api.opening}
      propertyId="p-1"
      spendingApi={api.spending}
    />,
  );
}

function card(name: string): HTMLElement {
  return screen.getByRole("region", { name });
}

describe("Ledger design 5 (DL-345): the Ledger Overview", () => {
  it("TEST-FE-2621 shows where the money is and what needs the person today, each card from its own read", async () => {
    const api = fakes();
    show(api);
    const bank = await screen.findByRole("region", { name: "Bank and cash" });
    await within(bank).findByText("$18,652.40");
    expect(within(bank).getByText("8,120,000 ៛")).toBeInTheDocument();
    expect(within(bank).getAllByText("Matched to 31/08/2027")).toHaveLength(2);
    expect(within(bank).getByText("Counted 23/09/2027")).toBeInTheDocument();
    // The total of the money accounts, and the app's riel rate.
    expect(within(bank).getByText("$21,897.34")).toBeInTheDocument();
    expect(
      within(bank).getByText(/Riel at the app rate: 4,050 ៛ = \$1/),
    ).toBeInTheDocument();
    expect(
      within(bank).getByRole("link", { name: "Open Bank and cash" }),
    ).toHaveAttribute("href", "#/bankcash");

    const todo = card("To do");
    await within(todo).findByText("Records to check");
    const rows = within(todo).getAllByRole("link");
    expect(rows.map((row) => row.getAttribute("href"))).toEqual([
      "#/needscheck",
      "#/exreqs",
      "#/exreqs",
      "#/bills",
      "#/expenses",
    ]);
    expect(rows[1]).toHaveTextContent(
      "1Expense requests waitingER270031 · Lift door repair · $240.00",
    );
    expect(rows[2]).toHaveTextContent("Expense reports late");
    expect(rows[3]).toHaveTextContent(
      "Sokha Hardware · $310.00 · due 20/09/2027",
    );
    // Finance review fix 4: who added each new supplier, the day, and what was spent with it.
    expect(rows[4]).toHaveTextContent("New suppliers this month");
    expect(
      within(todo).getByText(
        "Dara Plumbing · added by Chan Dara on 03/09/2027 · spent $120.00",
      ),
    ).toBeInTheDocument();
    // A kind this screen does not know yet is left out.
    expect(rows).toHaveLength(5);

    const owe = card("Money customers owe");
    expect(await within(owe).findByText("$4,860.00")).toBeInTheDocument();
    expect(within(owe).getByText("$1,135.00")).toBeInTheDocument();
    expect(within(owe).getByText("1–30 days")).toBeInTheDocument();
    expect(within(owe).queryByText("61–90 days")).toBeNull();
    expect(within(owe).getByRole("link", { name: "Aging" })).toHaveAttribute(
      "href",
      "#/statements?show=customer-aging",
    );

    const bills = card("Bills to pay");
    expect(await within(bills).findByText("$1,020.00")).toBeInTheDocument();
    expect(within(bills).getByText("$310.00")).toBeInTheDocument();
    expect(
      within(bills).getByText(
        "Next due: Bright Clean Supplies, $420.00 on 30/09/2027",
      ),
    ).toBeInTheDocument();

    const month = card("This month");
    expect(await within(month).findByText("$13,065.00")).toBeInTheDocument();
    expect(
      within(month).getByText("Profit so far, 01/09/2027 to 24/09/2027"),
    ).toBeInTheDocument();
    expect(
      within(month).getByText("August 2027, whole month: $14,016.60"),
    ).toBeInTheDocument();
    // Spending is income less profit: $21,480.00 less $13,065.00.
    expect(within(month).getByText("$8,415.00")).toBeInTheDocument();

    const chart = card("Cash in and out, last 6 months");
    const columns = await within(chart).findAllByRole("button");
    expect(columns).toHaveLength(6);
    expect(columns[5]).toHaveAccessibleName(
      "September 2027, Money in: $21,480.00, Money out: $22,905.00, Change in cash: -$1.4k",
    );
    expect(
      within(chart).getByText(
        "Cash basis, so it differs from profit. September 2027 is up to today.",
      ),
    ).toBeInTheDocument();

    const close = card("Month end");
    expect(await within(close).findByText("August 2027")).toBeInTheDocument();
    expect(within(close).getByText("Closed 03/09/2027")).toBeInTheDocument();
    expect(within(close).getByText("Open")).toBeInTheDocument();
    // FIX and CHECK lines are to look at; an INFO line is not.
    expect(within(close).getByText("2 to look at")).toBeInTheDocument();

    // The Ledger has started and its Opening balances are posted: no Getting started.
    expect(
      screen.queryByRole("region", { name: "Getting started" }),
    ).toBeNull();
    expect(api.spending.form).not.toHaveBeenCalled();
    expect(api.ledger.methodAccounts).not.toHaveBeenCalled();
  });

  it("TEST-FE-2622 a minus amount is red with its minus, and nothing waiting says so", async () => {
    const api = fakes({
      profit: -50000,
      requests: [],
      needs: 0,
      overview: { ...OVERVIEW, new_suppliers: [], todo: [] },
    });
    vi.mocked(api.spending.bills).mockResolvedValue([]);
    show(api);
    const month = await screen.findByRole("region", { name: "This month" });
    const loss = await within(month).findByText("-$500.00");
    expect(loss).toHaveClass("ui-neg");
    const todo = card("To do");
    expect(
      await within(todo).findByText("Nothing is waiting for you."),
    ).toBeInTheDocument();
    expect(
      within(card("Bills to pay")).getByText(
        "No supplier bill is waiting to be paid.",
      ),
    ).toBeInTheDocument();
    // The change in cash under a month with more out than in has its minus.
    const chart = card("Cash in and out, last 6 months");
    expect(within(chart).getByText("-$1.4k")).toBeInTheDocument();
    expect(within(chart).getByText("+$7.7k")).toBeInTheDocument();
  });

  it("TEST-FE-2623 a failed read shows Try again in its own card only, and Try again reads only that again", async () => {
    const api = fakes();
    vi.mocked(api.ledger.report).mockImplementation((_, name) =>
      name === "customer-aging"
        ? Promise.reject(new Error("down"))
        : Promise.resolve(pnl(1306500)),
    );
    show(api);
    const owe = await screen.findByRole("region", {
      name: "Money customers owe",
    });
    const retry = await within(owe).findByRole("button", { name: "Try again" });
    // The other cards still show their numbers.
    expect(
      await within(card("This month")).findByText("$13,065.00"),
    ).toBeInTheDocument();
    expect(
      within(card("Bank and cash")).queryByRole("button", {
        name: "Try again",
      }),
    ).toBeNull();
    vi.mocked(api.ledger.report).mockResolvedValue(AGING);
    const before = vi.mocked(api.cash.read).mock.calls.length;
    fireEvent.click(retry);
    expect(await within(owe).findByText("$4,860.00")).toBeInTheDocument();
    expect(vi.mocked(api.cash.read).mock.calls.length).toBe(before);
    // A failed part of the To-do list says so, and the rest of the list still shows.
    cleanup();
    const other = fakes();
    vi.mocked(other.spending.bills).mockRejectedValue(new Error("down"));
    show(other);
    const todo = await screen.findByRole("region", { name: "To do" });
    expect(
      await within(todo).findByText("Part of this list could not be loaded."),
    ).toBeInTheDocument();
    expect(within(todo).getByText("Records to check")).toBeInTheDocument();
  });

  it("TEST-FE-2624 before the Ledger starts, Getting started lists the setup and no money card shows", async () => {
    const api = fakes({
      opening: { ...OPENING_DRAFT, today: "2026-12-04" },
      cash: { ...CASH, petty: null },
    });
    show(api);
    const start = await screen.findByRole("region", {
      name: "Getting started",
    });
    expect(
      within(start).getByText("The Ledger starts on 01/01/2027"),
    ).toBeInTheDocument();
    await within(start).findByText("Opening balances");
    expect(
      within(start).getByText("What each account held on 01/01/2027"),
    ).toBeInTheDocument();
    expect(
      within(start).getByRole("link", { name: "Set up Opening balances" }),
    ).toHaveAttribute("href", "#/lopening");
    expect(
      within(start).getByText("Without an account: Wing transfer"),
    ).toBeInTheDocument();
    expect(
      within(start).getByRole("link", {
        name: "Set up Payment method accounts",
      }),
    ).toHaveAttribute("href", "#/needscheck");
    // The bank and cash accounts are there: Done.
    expect(within(start).getAllByText("Done")).toHaveLength(1);
    expect(
      within(start).getByRole("link", {
        name: "Set up Expense limit and petty cash amount",
      }),
    ).toHaveAttribute("href", "#/settings");
    expect(
      screen.getByRole("region", { name: "What Overview will show" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Bank and cash" })).toBeNull();
    expect(screen.queryByRole("region", { name: "To do" })).toBeNull();
  });

  it("TEST-FE-2625 once started with Opening balances still a draft, Getting started sits above the money cards; a step the person may not open is the Owner's", async () => {
    const manager = new Set([
      "ledger.read",
      "expenses.request",
      "expenses.approve",
    ]);
    const api = fakes({
      opening: OPENING_DRAFT,
      methodsSet: true,
    });
    show(api, manager);
    const start = await screen.findByRole("region", {
      name: "Getting started",
    });
    expect(
      await within(start).findByText(
        "The Ledger has started. Finish these so the books are complete.",
      ),
    ).toBeInTheDocument();
    expect(within(start).getAllByText("Done")).toHaveLength(3);
    expect(
      within(start).getByRole("link", { name: "Set up Opening balances" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("region", { name: "Bank and cash" }),
    ).toBeInTheDocument();
    // Without the Books check right, the Month end card leaves that line out and never reads it.
    const close = card("Month end");
    await within(close).findByText("August 2027");
    expect(within(close).queryByText("Books check last night")).toBeNull();
    expect(api.books.read).not.toHaveBeenCalled();
    // A Manager without Settings: the Expense limit step is the Owner's.
    cleanup();
    show(
      fakes({
        opening: OPENING_DRAFT,
        form: { ...FORM, expense_limit_cents: null },
      }),
      manager,
    );
    const again = await screen.findByRole("region", {
      name: "Getting started",
    });
    expect(
      await within(again).findByText("The Owner sets this up"),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2626 the Overview is the first Ledger item, for ledger.read; without Expense requests its list is not read", async () => {
    const ledger = MENU.find((group) => group.label?.[0] === "Ledger");
    expect(ledger?.items[0]?.page).toBe("loverview");
    expect(pageAllowed("loverview", new Set(["expenses.request"]))).toBe(false);
    expect(pageAllowed("loverview", new Set(["ledger.read"]))).toBe(true);
    const api = fakes();
    show(api, new Set(["ledger.read"]));
    const todo = await screen.findByRole("region", { name: "To do" });
    await within(todo).findByText("Records to check");
    expect(api.spending.requests).not.toHaveBeenCalled();
    expect(within(todo).queryByText("Expense requests waiting")).toBeNull();
    expect(
      within(todo).queryByText("Part of this list could not be loaded."),
    ).toBeNull();
    // Short figures for the chart: the axis and the change in cash.
    expect(compactMoney(2_500_000)).toBe("$25k");
    expect(compactMoney(123_456_789)).toBe("$1.2M");
    expect(compactMoney(80_000)).toBe("$800");
    expect(compactMoney(720_000, true)).toBe("+$7.2k");
    expect(compactMoney(-142_500, true)).toBe("-$1.4k");
    expect(compactMoney(0, true)).toBe("$0");
  });

  it("TEST-FE-2627 the paired columns put money in and out side by side with a legend, a line under each month and a table for screen readers", () => {
    render(
      <PairedColumns
        axisFormat={compactMoney}
        columns={[
          { label: "Aug", tip: "August 2027", values: [260200, 183300] },
          { label: "Sep", tip: "September 2027", values: [214800, 229050] },
        ]}
        format={(value) => `$${(value / 100).toFixed(2)}`}
        head="Month"
        series={["Money in", "Money out"]}
        title="Cash in and out"
        under={(column) =>
          compactMoney((column.values[0] ?? 0) - (column.values[1] ?? 0), true)
        }
        underLabel="Change in cash"
      />,
    );
    const legend = screen.getByRole("list");
    expect(legend).toHaveTextContent("Money inMoney out");
    const [august] = screen.getAllByRole("button");
    expect(august).toHaveAttribute(
      "data-tip",
      "August 2027\nMoney in: $2602.00\nMoney out: $1833.00\nChange in cash: +$769",
    );
    expect(screen.getByText("+$769")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Cash in and out" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    // Both bars of a column start from zero on one axis: the taller one fills its height.
    const bars = august?.querySelectorAll(".rp-vc-bar");
    expect(bars).toHaveLength(2);
    // The axis tops out close above the highest bar: $26,020 gives $30k, not $50k.
    expect(closeTop(2_602_000)).toBe(3_000_000);
    expect(closeTop(1_000_000)).toBe(1_000_000);
    expect(closeTop(1_100_000)).toBe(1_500_000);
    expect(closeTop(9_000_000)).toBe(10_000_000);
    expect(closeTop(0)).toBe(1);
  });
});

describe("Ledger design 7 (DL-347): the Month end card names the next month to close", () => {
  function period(starts: string, ends: string): MonthEnd["months"][number] {
    return {
      id: `p-${starts}`,
      starts_on: starts,
      ends_on: ends,
      status: "OPEN",
      fiscal_year: Number(starts.slice(0, 4)),
      closed_by_name: null,
      closed_at: null,
    };
  }

  it("TEST-FE-2628 an ended month not closed is the next to close, not Open, and many such months are counted", async () => {
    const ended = [
      period("2026-11-01", "2026-11-30"),
      period("2026-02-01", "2026-02-28"),
      period("2026-01-01", "2026-01-31"),
    ];
    const api = fakes();
    vi.mocked(api.close.read).mockResolvedValue({
      ...CLOSE,
      today: "2026-12-05",
      // Today's month has not ended: it is not counted as waiting.
      months: [period("2026-12-01", "2026-12-31"), ...ended],
      month: ended[2] ?? null,
    });
    const { unmount } = show(api);
    let close = card("Month end");
    expect(
      await within(close).findByText("Next to close: January 2026"),
    ).toBeInTheDocument();
    expect(within(close).getByText("3 months not closed")).toBeInTheDocument();
    expect(within(close).queryByText("Open")).toBeNull();
    expect(within(close).getByText("No month closed yet")).toBeInTheDocument();
    unmount();

    // One ended month waiting says Not closed, without a count.
    const september = period("2027-09-01", "2027-09-30");
    vi.mocked(api.close.read).mockResolvedValue({
      ...CLOSE,
      today: "2027-10-02",
      months: [period("2027-10-01", "2027-10-31"), september, ...CLOSE.months],
      month: september,
    });
    show(api);
    close = card("Month end");
    expect(
      await within(close).findByText("Next to close: September 2027"),
    ).toBeInTheDocument();
    expect(within(close).getByText("Not closed")).toBeInTheDocument();
    expect(within(close).queryByText(/months not closed/)).toBeNull();
  });

  it("TEST-FE-2709 (DL-377) big expenses, money drafts and cash counts that wait are To do lines with their pages", async () => {
    const api = fakes({
      requests: [],
      needs: 0,
      overview: {
        ...OVERVIEW,
        new_suppliers: [],
        todo: [
          {
            key: "expenses_waiting",
            count: 2,
            total_cents: 45000,
            link: "expenses",
          },
          {
            key: "drafts_to_confirm",
            count: 3,
            total_cents: 0,
            link: "approvals",
          },
          {
            key: "cash_counts_waiting",
            count: 1,
            total_cents: 1400,
            link: "bankcash",
          },
        ],
      },
    });
    vi.mocked(api.spending.bills).mockResolvedValue([]);
    show(api);
    const todo = card("To do");
    await within(todo).findByText("Big expenses waiting for the Owner");
    const rows = within(todo).getAllByRole("link");
    expect(rows.map((row) => row.getAttribute("href"))).toEqual([
      "#/expenses",
      "#/approvals",
      "#/bankcash",
    ]);
    expect(rows[0]).toHaveTextContent("Total: $450.00");
    expect(rows[1]).toHaveTextContent("3Money drafts to confirm");
    expect(rows[2]).toHaveTextContent("Total difference: $14.00");
  });
});
