import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isDay } from "../shell/DateInput";
import {
  type Account,
  type Chart,
  type Entry,
  type Journal,
  LedgerError,
  type LedgerApi,
  type MethodAccount,
  type PostingProblem,
  type Report,
} from "./ledgerClient";
import { LedgerPage, type LedgerTab } from "./LedgerPage";
import type { MonthNoteApi } from "./monthNoteClient";

beforeEach(() => {
  window.location.hash = "";
});

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`missing item ${String(index)}`);
  return item;
}

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

function account(extra: Partial<Account>): Account {
  return {
    code: "1010",
    name_en: "Cash on hand (USD)",
    name_km: "សាច់ប្រាក់ក្នុងដៃ (USD)",
    account_type: "ASSET",
    control_source: null,
    cash_kind: null,
    tax_locked: false,
    active: true,
    used: true,
    balance_cents: 116481,
    ...extra,
  };
}

const CHART: Chart = {
  as_of: "2027-01-31",
  accounts: [
    account({}),
    account({
      code: "1020",
      name_en: "ABA Bank · USD account",
      name_km: null,
      balance_cents: 1654687,
    }),
    account({
      code: "1100",
      name_en: "Customer debt · Invoices",
      control_source: "INVOICES",
      balance_cents: 615725,
    }),
    account({
      code: "2400",
      name_en: "Taxes to pay",
      account_type: "LIABILITY",
      tax_locked: true,
      used: false,
      balance_cents: 0,
    }),
    account({
      code: "4010",
      name_en: "Rent",
      name_km: "ឈ្នួល",
      account_type: "INCOME",
      balance_cents: 2504000,
    }),
  ],
};

const JOURNAL: Journal = {
  month: null,
  months: ["2027-01-01"],
  newest_only: true,
  entries: [
    {
      entry_number: "JE270002",
      entry_date: "2027-01-25",
      entry_kind: "AUTO",
      description: "Invoice INV270001 issued",
      source_type: "INVOICE",
      source_number: "INV270001",
      source_link: { page: "invoices", detail: "inv:i-1" },
      amount_cents: 42300,
      reverses: null,
      reversed_by: null,
    },
    {
      entry_number: "JE270001",
      entry_date: "2027-01-08",
      entry_kind: "AUTO",
      description: "Expense EX270001: EDC",
      source_type: "EXPENSE",
      source_number: "EX270001",
      source_link: null,
      amount_cents: 117700,
      reverses: null,
      reversed_by: "JE270003",
    },
  ],
};

const ENTRY: Entry = {
  ...at(JOURNAL.entries, 0),
  reason: null,
  posted_at: "2027-01-25T16:50:00Z",
  posted_by_name: null,
  approved_by_name: null,
  month_closed: false,
  lines: [
    {
      account_code: "1100",
      account_name_en: "Customer debt · Invoices",
      account_name_km: null,
      debit_cents: 42300,
      credit_cents: 0,
      memo: "INV270001",
    },
    {
      account_code: "4010",
      account_name_en: "Rent",
      account_name_km: "ឈ្នួល",
      debit_cents: 0,
      credit_cents: 42300,
      memo: null,
    },
  ],
};

const PROBLEMS: PostingProblem[] = [
  {
    posting_key: "payment:p-1",
    source_type: "PAYMENT",
    source_id: "p-1",
    event_date: "2027-01-12",
    problem: "No ledger account is set for the Payment Method KHQR",
    first_seen_at: "2027-01-12T03:00:00Z",
    source_number: "RCP270004",
    source_link: { page: "payments", detail: "receipt:p-1" },
  },
  {
    posting_key: "invoice:i-9:issue",
    source_type: "INVOICE",
    source_id: "i-9",
    event_date: "2027-01-13",
    problem:
      'new row for relation "gl_journal_lines" violates check constraint',
    first_seen_at: "2027-01-13T03:00:00Z",
    source_number: "INV270009",
    source_link: { page: "invoices", detail: "inv:i-9" },
  },
];

const METHODS: MethodAccount[] = [
  {
    kind: "PAYMENT",
    method_id: "m-cash",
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
    method_id: "m-khqr",
    code: "KHQR",
    name: "KHQR",
    account_code: null,
    account_name: null,
    effective_from: null,
    riel_account_code: null,
    riel_account_name: null,
  },
  {
    kind: "REFUND",
    method_id: "r-cash",
    code: "CASH",
    name: "Cash",
    account_code: "1010",
    account_name: "Cash on hand (USD)",
    effective_from: "2027-01-01",
    riel_account_code: null,
    riel_account_name: null,
  },
];

const PROFIT: Report = {
  report: "profit-and-loss",
  title: "Profit and loss",
  period: "January 2027",
  state: "Open, may still change",
  columns: [
    { key: "code", label: "Account", kind: "text" },
    { key: "name", label: "Name", kind: "text" },
    { key: "this_month", label: "This month", kind: "money" },
  ],
  rows: [
    { line: "heading", code: null, name: "Income" },
    { line: "account", code: "4010", name: "Rent", this_month: 42300 },
    { line: "total", code: null, name: "Total income", this_month: 42300 },
  ],
  check: { ok: true, text: "Profit matches the Balance sheet" },
};

function fakeApi(extra: Partial<LedgerApi> = {}): LedgerApi {
  return {
    accounts: vi.fn(() => Promise.resolve(CHART)),
    entries: vi.fn(() => Promise.resolve(JOURNAL)),
    entry: vi.fn(() => Promise.resolve(ENTRY)),
    needsCheck: vi.fn(() => Promise.resolve(PROBLEMS)),
    methodAccounts: vi.fn(() => Promise.resolve(METHODS)),
    setMethodAccount: vi.fn(() => Promise.resolve(METHODS)),
    recordRefundRiel: vi.fn(() => Promise.resolve()),
    report: vi.fn(() => Promise.resolve(PROFIT)),
    reportFile: vi.fn(() =>
      Promise.resolve({ fileName: "profit-and-loss.xlsx", file: new Blob() }),
    ),
    booksCheck: vi.fn(() =>
      Promise.resolve([
        {
          check_code: "CUSTOMER_DEBT",
          accounts: "1100 + 1110",
          in_books: 615725,
          in_list: 615725,
          ok: true,
        },
        {
          check_code: "EVERY_RECORD_POSTED",
          accounts: null,
          in_books: 0,
          in_list: 2,
          ok: false,
        },
      ]),
    ),
    ...extra,
  };
}

function show(
  tab: LedgerTab,
  api: LedgerApi,
  capabilities: ReadonlySet<string> | null = new Set(["ledger.read"]),
  language: "en" | "km" = "en",
) {
  return render(
    <LedgerPage
      active
      api={api}
      capabilities={capabilities}
      language={language}
      propertyId="prop-1"
      tab={tab}
    />,
  );
}

// Ledger design 3 (DL-343): the plain "#/statements" is the list of reports; a report has its
// own address.
function openReport(report: string) {
  window.location.hash = `#/statements?show=${report}`;
}

function go(hash: string) {
  window.location.hash = hash;
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

describe("Journal entries", () => {
  it("TEST-FE-1190 lists entries newest first with the record they came from", async () => {
    const api = fakeApi();
    show("journal", api);
    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("JE270002");
    expect(rows[1]).toHaveTextContent("Invoice issued");
    expect(rows[1]).toHaveTextContent("$423.00");
    expect(
      within(at(rows, 1)).getByRole("link", { name: "INV270001" }),
    ).toHaveAttribute("href", "#/invoices/inv%3Ai-1");
    expect(rows[2]).toHaveTextContent("EX270001");
    expect(
      screen.getByText(/Showing the latest 2 entries/),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1191 reads one month when a month is picked", async () => {
    const api = fakeApi();
    show("journal", api);
    const month = await screen.findByLabelText("Month");
    fireEvent.change(month, { target: { value: "2027-01-01" } });
    await waitFor(() => {
      expect(api.entries).toHaveBeenLastCalledWith("prop-1", "2027-01-01");
    });
  });

  it("TEST-FE-1192 opens one entry from the address with its lines and totals", async () => {
    window.location.hash = "#/journal/JE270002";
    const api = fakeApi();
    show("journal", api);
    expect(
      await screen.findByRole("heading", { name: "JE270002" }),
    ).toBeInTheDocument();
    expect(api.entry).toHaveBeenCalledWith("prop-1", "JE270002");
    expect(screen.getByText("Balanced")).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(table).toHaveTextContent("1100 · Customer debt · Invoices");
    expect(within(table).getAllByText("$423.00").length).toBeGreaterThanOrEqual(
      4,
    );
    expect(screen.getByText(/Posted by: System/)).toBeInTheDocument();
  });

  it("TEST-FE-1193 says when the entry is not in the ledger", async () => {
    window.location.hash = "#/journal/JE279999";
    show(
      "journal",
      fakeApi({
        entry: vi.fn(() => Promise.reject(new LedgerError(404))),
      }),
    );
    expect(
      await screen.findByText(
        "This entry could not be found. Go back to Journal entries and try again.",
      ),
    ).toBeInTheDocument();
  });
});

describe("Chart of accounts", () => {
  it("TEST-FE-1194 groups accounts by type with their balance and marks", async () => {
    show("chart", fakeApi());
    // Ledger design 2 (DL-342): one table; each account type is a section row in it.
    const assets = await screen.findByRole("columnheader", { name: "Assets" });
    expect(assets).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Liabilities" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("table")).toHaveLength(1);
    expect(screen.getByText("Control account")).toBeInTheDocument();
    expect(screen.getByText("Locked: awaiting tax rules")).toBeInTheDocument();
    expect(screen.getByText("$16,546.87")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "4010" })).toHaveAttribute(
      "href",
      "#/chart/4010",
    );
  });

  it("TEST-FE-1157 shows Khmer account names when the screen is in Khmer", async () => {
    show("chart", fakeApi(), new Set(["ledger.read"]), "km");
    expect(await screen.findByText("ឈ្នួល")).toBeInTheDocument();
    // An account with no Khmer name keeps its English name.
    expect(screen.getByText("ABA Bank · USD account")).toBeInTheDocument();
  });

  it("TEST-FE-1158 opens an account with every line and the running balance", async () => {
    window.location.hash = "#/chart/1010";
    const api = fakeApi({
      report: vi.fn(() =>
        Promise.resolve<Report>({
          ...PROFIT,
          report: "account-detail",
          columns: [],
          rows: [
            {
              line: "total",
              entry_date: "2027-01-01",
              entry_number: null,
              balance: 0,
            },
            {
              line: "account",
              entry_date: "2027-01-08",
              entry_number: "JE270001",
              description: "Cash sale",
              debit: 5000,
              credit: null,
              balance: 5000,
            },
          ],
        }),
      ),
    });
    show("chart", api);
    expect(
      await screen.findByRole("link", { name: "JE270001" }),
    ).toHaveAttribute("href", "#/journal/JE270001");
    expect(api.report).toHaveBeenCalledWith("prop-1", "account-detail", {
      account: "1010",
      from: undefined,
      to: undefined,
    });
    expect(screen.getByText("Opening balance")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This account has entries, so it can be deactivated but never deleted.",
      ),
    ).toBeInTheDocument();
  });
});

describe("Needs check", () => {
  it("TEST-FE-1159 lists records waiting with a reason in the screen's words only", async () => {
    show("needscheck", fakeApi());
    expect(
      await screen.findByText(
        "No ledger account is set for the Payment Method KHQR",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/violates check constraint/)).toBeNull();
    expect(
      screen.getByText(/This record could not be posted/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "RCP270004" })).toHaveAttribute(
      "href",
      "#/payments/receipt%3Ap-1",
    );
    // Only the Owner (ledger.accounts.manage) sets accounts.
    expect(
      screen.queryByRole("button", { name: "Set the account" }),
    ).toBeNull();
    expect(
      screen.getAllByText("Only the Owner sets these accounts.").length,
    ).toBe(2);
  });

  it("TEST-FE-1160 lets the Owner set a method's account from a date", async () => {
    const api = fakeApi();
    show("needscheck", api, new Set(["ledger.read", "ledger.accounts.manage"]));
    const buttons = await screen.findAllByRole("button", {
      name: "Set the account",
    });
    fireEvent.click(at(buttons, 0));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Ledger account for KHQR");
    fireEvent.change(within(dialog).getByLabelText(/Account/), {
      target: { value: "1020" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.setMethodAccount).toHaveBeenCalledWith(
        "prop-1",
        expect.objectContaining({
          kind: "PAYMENT",
          method_id: "m-khqr",
          account_code: "1020",
          // A method with no account starts on the oldest waiting record.
          effective_from: "2027-01-12",
        }),
      );
    });
    expect(
      await screen.findByText("KHQR now uses account 1020."),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1298 sends riel to a Payment Method's riel account and keeps the riel bank out of the main list", async () => {
    const chart: Chart = {
      ...CHART,
      accounts: [
        ...CHART.accounts,
        account({
          code: "1011",
          name_en: "Cash on hand (KHR)",
          cash_kind: "CASH_KHR",
        }),
        account({
          code: "1021",
          name_en: "ABA Bank · KHR account",
          cash_kind: "BANK_KHR",
        }),
      ],
    };
    const methods: MethodAccount[] = METHODS.map((method) =>
      method.method_id === "m-cash"
        ? {
            ...method,
            riel_account_code: "1011",
            riel_account_name: "Cash on hand (KHR)",
          }
        : method,
    );
    const api = fakeApi({
      accounts: vi.fn(() => Promise.resolve(chart)),
      methodAccounts: vi.fn(() => Promise.resolve(methods)),
    });
    show("needscheck", api, new Set(["ledger.read", "ledger.accounts.manage"]));
    expect(
      await screen.findByText("Riel: 1011 · Cash on hand (KHR)"),
    ).toBeInTheDocument();
    const buttons = await screen.findAllByRole("button", {
      name: "Set the account",
    });
    fireEvent.click(at(buttons, 0));
    const dialog = await screen.findByRole("dialog");
    const main = within(dialog).getByLabelText(/Account/);
    expect(within(main).queryByRole("option", { name: /1021/ })).toBeNull();
    const riel = within(dialog).getByLabelText("Riel account");
    expect(riel).toHaveValue("");
    expect(
      within(riel)
        .getAllByRole("option")
        .map((option) => option.getAttribute("value")),
    ).toEqual(["", "1011", "1021"]);
    fireEvent.change(main, { target: { value: "1020" } });
    fireEvent.change(riel, { target: { value: "1021" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.setMethodAccount).toHaveBeenCalledWith(
        "prop-1",
        expect.objectContaining({
          method_id: "m-khqr",
          account_code: "1020",
          riel_account_code: "1021",
        }),
      );
    });
  });

  it("TEST-FE-1701 pays a Refund from the riel bank and takes the riel paid once", async () => {
    const chart: Chart = {
      ...CHART,
      accounts: [
        ...CHART.accounts,
        account({
          code: "1021",
          name_en: "ABA Bank · KHR account",
          cash_kind: "BANK_KHR",
        }),
      ],
    };
    const waiting: PostingProblem[] = [
      {
        posting_key: "refund:r-7",
        source_type: "REFUND",
        source_id: "r-7",
        event_date: "2027-01-14",
        problem: "Type the riel paid for this Refund",
        first_seen_at: "2027-01-14T03:00:00Z",
        source_number: "RFD270007",
        source_link: null,
      },
      {
        posting_key: "refund:r-8",
        source_type: "REFUND",
        source_id: "r-8",
        event_date: "2027-01-15",
        problem: "Ready: it posts at the next run",
        first_seen_at: "2027-01-15T03:00:00Z",
        source_number: "RFD270008",
        source_link: null,
      },
    ];
    const api = fakeApi({
      accounts: vi.fn(() => Promise.resolve(chart)),
      needsCheck: vi.fn(() => Promise.resolve(waiting)),
    });
    show(
      "needscheck",
      api,
      new Set(["ledger.read", "ledger.accounts.manage", "ledger.money_move"]),
    );
    expect(
      await screen.findByText(
        "Paid from a riel account. Enter the riel amount paid out. The Customer still received dollars.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Fixed. It goes to the ledger at the next posting run."),
    ).toBeInTheDocument();
    // Only the waiting Refund takes riel.
    const typeButtons = screen.getAllByRole("button", {
      name: "Enter riel amount",
    });
    expect(typeButtons).toHaveLength(1);
    fireEvent.click(at(typeButtons, 0));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Riel paid for RFD270007");
    const box = within(dialog).getByLabelText(/Riel paid/);
    fireEvent.change(box, { target: { value: "41.5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText(
        "Type whole riel, more than 0, like 41,000.",
      ),
    ).toBeInTheDocument();
    expect(api.recordRefundRiel).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "410,000" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.recordRefundRiel).toHaveBeenCalledWith("prop-1", {
        refund_id: "r-7",
        riel_minor: 410000,
      });
    });
    expect(
      await screen.findByText(
        "The riel for RFD270007 is saved. It goes to the ledger at the next posting run.",
      ),
    ).toBeInTheDocument();
    // A Refund method may use the riel bank account as its account.
    const change = screen.getAllByRole("button", { name: "Change" });
    fireEvent.click(at(change, change.length - 1));
    const methodDialog = await screen.findByRole("dialog");
    const main = within(methodDialog).getByLabelText(/Account/);
    expect(
      within(main).getByRole("option", { name: /1021/ }),
    ).toBeInTheDocument();
    expect(within(methodDialog).queryByLabelText("Riel account")).toBeNull();
  });

  it("TEST-FE-2907 (UX-46, DL-407) the riel paid for a Refund is whole riel and never more than was typed: an unclear amount is refused, and the box points to its message", async () => {
    const REFUSED = "Type whole riel, more than 0, like 41,000.";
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
      ["0", null],
    ];
    const waiting: PostingProblem = {
      posting_key: "refund:r-7",
      source_type: "REFUND",
      source_id: "r-7",
      event_date: "2027-01-14",
      problem: "Type the riel paid for this Refund",
      first_seen_at: "2027-01-14T03:00:00Z",
      source_number: "RFD270007",
      source_link: null,
    };
    const words = (riel: readonly number[]) =>
      riel.length === 0
        ? "nothing sent"
        : `sent ${riel.map(String).join(", ")}`;
    for (const [typed, right] of forms) {
      cleanup();
      const recordRefundRiel = vi.fn<LedgerApi["recordRefundRiel"]>(() =>
        Promise.resolve(),
      );
      show(
        "needscheck",
        fakeApi({
          needsCheck: vi.fn(() => Promise.resolve([waiting])),
          recordRefundRiel,
        }),
        new Set(["ledger.read", "ledger.money_move"]),
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Enter riel amount" }),
      );
      const dialog = await screen.findByRole("dialog");
      const box = within(dialog).getByLabelText(/Riel paid/);
      fireEvent.change(box, { target: { value: typed } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      // The press is answered: the riel is sent, or the box is marked.
      await waitFor(() => {
        expect(
          recordRefundRiel.mock.calls.length > 0 ||
            box.getAttribute("aria-invalid") === "true",
        ).toBe(true);
      });
      const where = `Refund, riel "${typed}"`;
      const got = words(
        recordRefundRiel.mock.calls.map(([, body]) => body.riel_minor),
      );
      const want = words(right === null ? [] : [right]);
      expect.soft(got, `${where}: ${got}, expected ${want}`).toBe(want);
      if (right !== null) continue;
      const message =
        (box.getAttribute("aria-describedby") ?? "")
          .split(/\s+/)
          .map((id) => document.getElementById(id))
          .find((element) => element?.classList.contains("ui-error") === true)
          ?.textContent ?? "no message";
      expect
        .soft(
          message,
          `${where}: the box points to "${message}", expected "${REFUSED}"`,
        )
        .toBe(REFUSED);
    }
  });

  it("TEST-FE-1161 says when nothing waits", async () => {
    show(
      "needscheck",
      fakeApi({ needsCheck: vi.fn(() => Promise.resolve([])) }),
    );
    // Full test 17/11/2026 (finding 1): it no longer claims every record is in the ledger.
    expect(await screen.findByText("Nothing to check.")).toBeInTheDocument();
  });

  it("says when the books were last updated, and warns when that was too long ago or never", async () => {
    const recent = {
      last: {
        at: "2026-11-17T11:14:00+00:00",
        posted: 107,
        needsCheck: 0,
        stale: false,
      },
      maxAgeMinutes: 10,
    };
    show(
      "needscheck",
      fakeApi({
        needsCheck: vi.fn(() => Promise.resolve([])),
        postingStatus: vi.fn(() => Promise.resolve(recent)),
      }),
    );
    expect(
      await screen.findByText(/^Books updated 17\/11\/2026 18:14\./),
    ).toBeInTheDocument();
    cleanup();
    show(
      "needscheck",
      fakeApi({
        needsCheck: vi.fn(() => Promise.resolve([])),
        postingStatus: vi.fn(() =>
          Promise.resolve({
            ...recent,
            last: { ...recent.last, stale: true },
          }),
        ),
      }),
    );
    expect(
      await screen.findByText(
        /^The books were last updated 17\/11\/2026 18:14\./,
      ),
    ).toBeInTheDocument();
    cleanup();
    show(
      "needscheck",
      fakeApi({
        needsCheck: vi.fn(() => Promise.resolve([])),
        postingStatus: vi.fn(() =>
          Promise.resolve({ last: null, maxAgeMinutes: 10 }),
        ),
      }),
    );
    expect(
      await screen.findByText(/^Posting has not run yet/),
    ).toBeInTheDocument();
  });
});

describe("Financial statements", () => {
  it("TEST-FE-1162 shows a statement with its state and check line", async () => {
    const api = fakeApi();
    openReport("profit-and-loss");
    show("statements", api);
    expect(
      await screen.findByRole("heading", { name: "Profit and loss" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Open, may still change")).toBeInTheDocument();
    expect(
      screen.getByText(/Profit matches the Balance sheet/),
    ).toBeInTheDocument();
    expect(api.report).toHaveBeenCalledWith(
      "prop-1",
      "profit-and-loss",
      expect.objectContaining({
        month: expect.stringMatching(/-01$/) as unknown,
      }),
    );
  });

  it("TEST-FE-1163 asks each statement for its own values", async () => {
    const api = fakeApi();
    openReport("profit-and-loss");
    show("statements", api);
    await screen.findByRole("heading", { name: "Profit and loss" });
    go("#/statements?show=balance-sheet");
    await waitFor(() => {
      expect(api.report).toHaveBeenLastCalledWith(
        "prop-1",
        "balance-sheet",
        expect.objectContaining({ as_of: expect.any(String) as unknown }),
      );
    });
    go("#/statements?show=customer-aging");
    await waitFor(() => {
      expect(api.report).toHaveBeenLastCalledWith(
        "prop-1",
        "customer-aging",
        {},
      );
    });
  });

  it("TEST-FE-1164 downloads Excel and PDF files", async () => {
    const api = fakeApi();
    const created = vi.fn(() => "blob:x");
    const revoked = vi.fn();
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked });
    openReport("profit-and-loss");
    show("statements", api);
    await screen.findByRole("heading", { name: "Profit and loss" });
    fireEvent.click(screen.getByRole("button", { name: "Export Excel" }));
    expect(
      await screen.findByText("Downloaded profit-and-loss.xlsx."),
    ).toBeInTheDocument();
    expect(api.reportFile).toHaveBeenCalledWith(
      "prop-1",
      "profit-and-loss",
      expect.objectContaining({ month: expect.any(String) as unknown }),
      "xlsx",
    );
    fireEvent.click(screen.getByRole("button", { name: "Export PDF (A4)" }));
    await waitFor(() => {
      expect(api.reportFile).toHaveBeenLastCalledWith(
        "prop-1",
        "profit-and-loss",
        expect.any(Object),
        "pdf",
      );
    });
  });

  it("TEST-FE-1165 shows the Books check lines", async () => {
    const api = fakeApi();
    // Ledger design 3 (DL-343): the Books reconciliation has its own page beside Month-end close.
    show("booksrec", api);
    expect(
      await screen.findByText("Every app money record has its entry"),
    ).toBeInTheDocument();
    expect(screen.getByText("2 waiting")).toBeInTheDocument();
    expect(screen.getByText("Does not match")).toBeInTheDocument();
  });

  it("TEST-FE-2474 (DL-283) the Month note shows under the chosen month's Profit and loss, only for people with the Books check right; only the Owner may write it again", async () => {
    const notes: MonthNoteApi = {
      read: vi.fn((_: string, month: string) =>
        Promise.resolve({
          month,
          closed: true,
          closed_at: "2026-11-03T09:00:00Z",
          enabled: true,
          limit_used: false,
          note: null,
        }),
      ),
      again: vi.fn(() => Promise.resolve()),
    };
    const api = fakeApi();
    const view = (rights: string[]) =>
      render(
        <LedgerPage
          active
          api={api}
          capabilities={new Set(rights)}
          language="en"
          monthNoteApi={notes}
          propertyId="prop-1"
          tab="statements"
        />,
      );
    openReport("profit-and-loss");
    view(["ledger.read"]);
    await screen.findByRole("heading", { name: "Profit and loss" });
    expect(screen.queryByRole("heading", { name: "Month note" })).toBeNull();
    expect(notes.read).not.toHaveBeenCalled();
    cleanup();

    view(["ledger.read", "accountant_ai.books_check", "accountant_ai.manage"]);
    expect(
      await screen.findByRole("heading", { name: "Month note" }),
    ).toBeInTheDocument();
    const month = screen.getByLabelText("Month");
    if (!(month instanceof HTMLSelectElement)) throw new Error("no month box");
    const earlier = at([...month.options], 1).value;
    fireEvent.change(month, { target: { value: earlier } });
    await waitFor(() => {
      expect(notes.read).toHaveBeenLastCalledWith("prop-1", earlier);
    });
    fireEvent.click(await screen.findByRole("button", { name: "Write again" }));
    await waitFor(() => {
      expect(notes.again).toHaveBeenCalledWith(
        "prop-1",
        earlier,
        expect.any(String),
      );
    });
    go("#/statements?show=balance-sheet");
    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: "Month note" })).toBeNull();
    });
    cleanup();

    openReport("profit-and-loss");
    view(["ledger.read", "accountant_ai.books_check"]);
    expect(
      await screen.findByText(/^No note for .* yet\.$/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Write again" })).toBeNull();
  });

  it('TEST-FE-2122 (owner 12/11/2026: "check all card is link to correct place") "#/statements?show=…" opens that statement and reads only it; "All reports" goes back to the list; opening a card\'s address again reads its statement for this month', async () => {
    const api = fakeApi();
    openReport("customer-aging");
    show("statements", api);
    await waitFor(() => {
      expect(api.report).toHaveBeenCalledWith("prop-1", "customer-aging", {});
    });
    // Only the statement the address names was read.
    expect(api.report).toHaveBeenCalledTimes(1);

    // Home's "Spent this month" card.
    go("#/statements?show=budget");
    await waitFor(() => {
      expect(api.report).toHaveBeenLastCalledWith("prop-1", "budget", {
        month: expect.stringMatching(/^\d{4}-\d{2}-01$/) as unknown,
      });
    });

    // Ledger design 3 (DL-343): "All reports" is a link back to the plain address, the list.
    expect(screen.getByRole("link", { name: "All reports" })).toHaveAttribute(
      "href",
      "#/statements",
    );
    const reads = vi.mocked(api.report).mock.calls.length;
    go("#/statements");
    expect(
      await screen.findByRole("heading", { name: "How we are doing" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(api.report).toHaveBeenCalledTimes(reads);
  });

  // T33 (UX-46): the date boxes of these reports are not a form, so each value read goes to the
  // server at once; a half-typed or unreal day must stay in the box and never be read.
  it("TEST-FE-2889 Balance sheet, Trial balance and Cash flow send no half-typed date: a report is read only for a whole, real day", async () => {
    const cases = [
      { report: "balance-sheet", box: "As at", key: "as_of" },
      { report: "trial-balance", box: "As at", key: "as_of" },
      { report: "cash-flow", box: "From", key: "from" },
      { report: "cash-flow", box: "To", key: "to" },
    ] as const;
    const typing = [
      "",
      "1",
      "15",
      "15/0",
      "15/03",
      "15/03/2",
      "15/03/20",
      "15/03/202",
      "30/02/2026",
      "15/03/2026",
    ];
    for (const { report, box, key } of cases) {
      cleanup();
      const api = fakeApi();
      openReport(report);
      show("statements", api);
      await waitFor(() => {
        expect(api.report).toHaveBeenCalledWith(
          "prop-1",
          report,
          expect.any(Object),
        );
      });
      vi.mocked(api.report).mockClear();

      const field = screen.getByRole("textbox", { name: box });
      for (const text of typing) {
        fireEvent.change(field, { target: { value: text } });
      }
      await waitFor(() => {
        expect(field).toHaveValue("15/03/2026");
      });

      const bad = vi
        .mocked(api.report)
        .mock.calls.map(([, , query]) => query[key] ?? "")
        .filter((value) => !isDay(value));
      expect
        .soft(
          bad,
          `${report} "${box}": reads sent with a half-typed or unreal date`,
        )
        .toEqual([]);
      expect
        .soft(
          api.report,
          `${report} "${box}": the whole day 15/03/2026 is read`,
        )
        .toHaveBeenLastCalledWith(
          "prop-1",
          report,
          expect.objectContaining({ [key]: "2026-03-15" }),
        );
    }
  });

  // T34 (UX-45): after a new month or date is picked, the report read for the old date must not
  // stand under the new one; the page says it is loading until the new read answers.
  it("TEST-FE-2891 a report says it is loading after a new month or date is picked, and never shows the old figures under the new date", async () => {
    const cases = [
      { report: "profit-and-loss", box: "Month" },
      { report: "budget", box: "Month" },
      { report: "balance-sheet", box: "As at" },
      { report: "trial-balance", box: "As at" },
      { report: "cash-flow", box: "From" },
      { report: "cash-flow", box: "To" },
    ] as const;
    for (const { report, box } of cases) {
      cleanup();
      let release: (value: Report) => void = () => undefined;
      const held = new Promise<Report>((resolve) => {
        release = resolve;
      });
      let reads = 0;
      const api = fakeApi({
        report: vi.fn(() => {
          reads += 1;
          return reads === 1
            ? Promise.resolve({ ...PROFIT, report, period: "Old period" })
            : held;
        }),
      });
      openReport(report);
      show("statements", api);
      expect(await screen.findByText("Old period")).toBeInTheDocument();

      if (box === "Month") {
        const month = screen.getByLabelText("Month");
        if (!(month instanceof HTMLSelectElement))
          throw new Error("no month box");
        fireEvent.change(month, {
          target: { value: at([...month.options], 1).value },
        });
      } else {
        fireEvent.change(screen.getByRole("textbox", { name: box }), {
          target: { value: "15/03/2026" },
        });
      }
      await waitFor(() => {
        expect(api.report).toHaveBeenCalledTimes(2);
      });

      expect
        .soft(
          screen.queryByText("Old period"),
          `${report} "${box}": the figures read for the old date still show under the new one`,
        )
        .toBeNull();
      expect
        .soft(
          screen.queryAllByText("Loading…"),
          `${report} "${box}": no loading sign while the new date is read`,
        )
        .not.toEqual([]);

      release({ ...PROFIT, report, period: "New period" });
      await waitFor(() => {
        expect(
          screen.queryByText("New period"),
          `${report} "${box}": the new figures show when the read answers`,
        ).not.toBeNull();
      });
    }
  });
});

describe("Ledger design 2 (DL-342)", () => {
  it("TEST-FE-2613 shows a report the way an accountant reads it: brackets for a minus, a dash for zero, the account in one cell, lines over the totals", async () => {
    const report: Report = {
      ...PROFIT,
      columns: [
        { key: "code", label: "Account", kind: "text" },
        { key: "name", label: "Name", kind: "text" },
        { key: "this_month", label: "This month", kind: "money" },
        { key: "last_month", label: "Last month", kind: "money" },
      ],
      rows: [
        { line: "heading", code: null, name: "Income" },
        {
          line: "account",
          code: "4010",
          name: "Rent",
          this_month: 1_710_000,
          last_month: 0,
        },
        {
          line: "account",
          code: "4100",
          name: "Exchange gain or loss",
          this_month: -1_240,
          last_month: 810,
        },
        {
          line: "total",
          code: null,
          name: "Total income",
          this_month: 1_708_760,
          last_month: 810,
        },
        {
          line: "total",
          code: null,
          name: "Profit (or loss)",
          this_month: 1_708_760,
          last_month: 810,
        },
      ],
    };
    openReport("profit-and-loss");
    show(
      "statements",
      fakeApi({ report: vi.fn(() => Promise.resolve(report)) }),
    );
    const table = await screen.findByRole("table");
    expect(
      screen.getByText("In US dollars. Minus amounts in brackets."),
    ).toBeInTheDocument();
    // The account's number and name are one "Account" column; no "Name" column.
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Account", "This month", "Last month"]);
    const rows = within(table).getAllByRole("row");
    expect(at(rows, 1)).toHaveClass("sec");
    expect(at(rows, 1)).toHaveTextContent("Income");
    expect(at(rows, 2)).toHaveClass("acc");
    expect(at(rows, 2)).toHaveTextContent("4010Rent17,100.00–0.00");
    // No dollar sign in a report cell; a minus is in brackets and red.
    expect(within(table).queryByText(/\$/)).toBeNull();
    const minus = within(at(rows, 3)).getByText("(12.40)");
    expect(minus).toHaveClass("ui-neg");
    expect(at(rows, 4)).toHaveClass("sub");
    expect(at(rows, 5)).toHaveClass("tot");
  });

  it("TEST-FE-2614 Needs check has one table: the Payment and Refund method accounts are lists", async () => {
    show(
      "needscheck",
      fakeApi(),
      new Set(["ledger.read", "ledger.accounts.manage"]),
    );
    await screen.findByText(
      "No ledger account is set for the Payment Method KHQR",
    );
    expect(screen.getAllByRole("table")).toHaveLength(1);
    const payment = screen.getByRole("list", { name: "Payment Method" });
    expect(within(payment).getAllByRole("listitem").length).toBeGreaterThan(0);
    expect(
      within(payment).getAllByRole("button", { name: "Set the account" })
        .length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByRole("list", { name: "Refund method" }),
    ).toBeInTheDocument();
  });
});

describe("Ledger design 3 (DL-343)", () => {
  it("TEST-FE-2617 the plain Financial statements address lists the reports in 4 groups, each a link to its own address, and reads no report", async () => {
    const api = fakeApi();
    show("statements", api);
    const groups = [
      ["How we are doing", ["Profit and loss", "Budget vs actual"]],
      [
        "What we own and owe",
        [
          "Balance sheet",
          "Accounts receivable aging",
          "Accounts payable aging",
        ],
      ],
      ["Money in and out", ["Cash flow"]],
      ["For the accountant", ["Trial balance"]],
    ] as const;
    for (const [group, reports] of groups) {
      const box = await screen.findByRole("region", { name: group });
      const links = within(box).getAllByRole("link");
      expect(links).toHaveLength(reports.length);
      reports.forEach((name, index) => {
        expect(at(links, index)).toHaveTextContent(name);
      });
    }
    expect(
      screen.getByRole("link", { name: /^Balance sheet/ }),
    ).toHaveAttribute("href", "#/statements?show=balance-sheet");
    expect(
      screen.getByText("Everything owned and owed on one day"),
    ).toBeInTheDocument();
    // The Books reconciliation moved beside Month-end close; the list says where it went.
    expect(
      screen.getByText(
        /The Books reconciliation is now beside Month-end close\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open it" })).toHaveAttribute(
      "href",
      "#/booksrec",
    );
    expect(screen.queryByRole("table")).toBeNull();
    expect(api.report).not.toHaveBeenCalled();
    expect(api.accounts).not.toHaveBeenCalled();
  });

  it("TEST-FE-2618 an old Books check address on Financial statements opens the Books reconciliation page", async () => {
    const api = fakeApi();
    openReport("books-check");
    show("statements", api);
    await waitFor(() => {
      expect(window.location.hash).toBe("#/booksrec");
    });
    expect(api.report).not.toHaveBeenCalled();
  });

  it("TEST-FE-2619 the Books reconciliation page has one short line and no second title", async () => {
    show("booksrec", fakeApi());
    expect(
      await screen.findByText(
        "Each control account in the books against the app record it comes from.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Books reconciliation" }),
    ).toBeNull();
    expect(screen.getAllByRole("table")).toHaveLength(1);
  });
});
