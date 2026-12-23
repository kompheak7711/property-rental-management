import { createHash } from "node:crypto";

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

import { ErrorSummaries } from "../shell/errorSummary";
import { PHONE } from "../shell/screenWidths";
import { openPageInAddress } from "../shell/useHashPage";
import { READ, billFile, fakeBillApi, reading } from "../test/billFixtures";

import { billApi, type BillRead, type RepeatedBill } from "./billClient";
import { EMPTY_BILL, READING_POLL, sendWithBill } from "./BillField";
import { LedgerError } from "./ledgerClient";
import { SpendingPage, type SpendingTab } from "./SpendingPage";
import {
  type ExpenseHold,
  type ExpenseRequest,
  type ExpenseRow,
  type RequestDetail,
  spendingApi,
  type SpendingApi,
  type SpendingForm,
  type SupplierBill,
} from "./spendingClient";

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`missing item ${String(index)}`);
  return item;
}

beforeEach(() => {
  window.location.hash = "";
});

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

const ME = "actor-me";

const FORM: SpendingForm = {
  today: "2027-02-10",
  expense_limit_cents: 10_000,
  asset_limit_cents: 50_000,
  report_days: 3,
  bill_days: 30,
  rate: { id: "rate-1", khr_per_usd: 4_100 },
  accounts: [
    {
      code: "6050",
      name_en: "Repairs and maintenance",
      name_km: "ការជួសជុល និងថែទាំ",
      account_type: "EXPENSE",
    },
    {
      code: "6010",
      name_en: "Electricity bill (EDC)",
      name_km: null,
      account_type: "EXPENSE",
    },
    {
      code: "1520",
      name_en: "Furniture and appliances in Units",
      name_km: null,
      account_type: "ASSET",
    },
  ],
  money_accounts: [
    {
      code: "1010",
      name_en: "Cash on hand (USD)",
      name_km: null,
      account_type: "ASSET",
    },
    {
      code: "1020",
      name_en: "ABA Bank · USD account",
      name_km: null,
      account_type: "ASSET",
    },
    {
      code: "1030",
      name_en: "Petty cash",
      name_km: null,
      account_type: "ASSET",
    },
  ],
  suppliers: [{ id: "sup-1", name: "Sok Hardware" }],
  units: [{ id: "unit-1", unit_number: "U205" }],
};

/** The supplier of each made-up request, as the server sends it beside the name. */
const REQUEST_SUPPLIER = { supplier_id: "sup-1" };

function req(extra: Partial<ExpenseRequest>): ExpenseRequest {
  return {
    ...REQUEST_SUPPLIER,
    id: "r-1",
    request_number: "ER270001",
    kind: "REQUEST",
    status: "WAITING",
    requested_by: "actor-staff",
    requested_by_name: "Chan Sophea",
    account_code: "6050",
    account_name: "Repairs and maintenance",
    account_name_km: "ការជួសជុល និងថែទាំ",
    description: "Bathroom tap leaking",
    reason: "Bathroom tap leaking",
    amount_cents: 6_000,
    original_currency: "USD",
    original_amount_minor: null,
    paid_how: "ADVANCE",
    paid_from_code: null,
    paid_from_name: null,
    paid_from_name_km: null,
    supplier_name: "Sok Hardware",
    unit_number: "U205",
    spent_on: null,
    decided_at: null,
    decision_note: null,
    own_spending_note: null,
    void_reason: null,
    created_at: "2027-02-09T08:30:00+07:00",
    is_late: false,
    advance_late: false,
    owed_to_staff_cents: 0,
    ...extra,
  };
}

const REQUESTS: ExpenseRequest[] = [
  req({}),
  req({
    id: "r-2",
    request_number: "ER270002",
    amount_cents: 52_000,
    account_code: "1520",
    account_name: "Furniture and appliances in Units",
    account_name_km: null,
    description: "Fridge in U204",
    paid_how: "CASH",
    paid_from_code: "1020",
    paid_from_name: "ABA Bank · USD account",
    unit_number: null,
  }),
  req({
    id: "r-3",
    request_number: "ER270003",
    status: "PAID_OUT",
    advance_late: true,
  }),
  req({
    id: "r-4",
    request_number: "ER270004",
    kind: "URGENT_REPORT",
    status: "DONE",
    paid_how: "OWN_MONEY",
    owed_to_staff_cents: 2_500,
    amount_cents: 2_500,
    spent_on: "2027-02-01",
  }),
  req({
    id: "r-5",
    request_number: "ER270005",
    requested_by: ME,
    requested_by_name: "Me",
  }),
  req({
    id: "r-6",
    request_number: "ER270006",
    status: "VOID",
    void_reason: "Sent twice",
  }),
];

const DETAIL: RequestDetail = {
  ...req({ id: "r-3", request_number: "ER270003", status: "DONE" }),
  steps: [
    {
      step: "SUBMITTED",
      note: null,
      at: "2027-02-09T08:30:00+07:00",
      by_name: "Chan Sophea",
    },
    {
      step: "APPROVED",
      note: null,
      at: "2027-02-09T09:00:00+07:00",
      by_name: "Sok Chenda",
    },
    {
      step: "PAID_OUT",
      note: null,
      at: "2027-02-09T09:05:00+07:00",
      by_name: null,
    },
  ],
  advance: {
    amount_cents: 6_000,
    paid_on: "2027-02-09",
    entry_number: "JE270010",
    by_name: "Sok Chenda",
    from_code: "1010",
  },
  expenses: [
    {
      id: "x-1",
      expense_number: "EX270004",
      expense_date: "2027-02-10",
      amount_cents: 5_000,
      bill_number: "SH-2210",
      status: "POSTED",
      entry_number: "JE270011",
      by_name: "Sok Chenda",
    },
  ],
  paybacks: [],
};

const EXPENSES: ExpenseRow[] = [
  {
    id: "x-1",
    expense_number: "EX270004",
    expense_date: "2027-02-10",
    status: "POSTED",
    account_code: "6050",
    account_name: "Repairs and maintenance",
    account_name_km: null,
    description: "Bathroom tap leaking",
    amount_cents: 5_000,
    paid_from_code: "1400",
    paid_from_name: "Staff advances",
    paid_from_name_km: null,
    bill_number: "SH-2210",
    supplier_name: "Sok Hardware",
    unit_number: "U205",
    request_number: "ER270003",
    void_reason: null,
    entry_number: "JE270011",
    supplier_bill_number: null,
    voided_by_name: null,
    voided_at: null,
    void_entry_number: null,
    bill_has_payments: false,
    owner_note: null,
  },
  {
    id: "x-2",
    expense_number: "EX270003",
    expense_date: "2027-02-08",
    status: "POSTED",
    account_code: "6010",
    account_name: "Electricity bill (EDC)",
    account_name_km: null,
    description: "EDC 01/2027",
    amount_cents: 117_700,
    paid_from_code: null,
    paid_from_name: null,
    paid_from_name_km: null,
    bill_number: null,
    supplier_name: "EDC",
    unit_number: null,
    request_number: null,
    void_reason: null,
    entry_number: "JE270009",
    supplier_bill_number: "SB270001",
    voided_by_name: null,
    voided_at: null,
    void_entry_number: null,
    bill_has_payments: true,
    owner_note: null,
  },
];

const BILLS: SupplierBill[] = [
  {
    id: "b-1",
    bill_number: "SB270001",
    status: "OPEN",
    supplier_name: "Lift Care Co.",
    supplier_reference: "LC-0831",
    bill_date: "2026-12-31",
    due_date: "2027-01-30",
    amount_cents: 22_000,
    still_to_pay_cents: 22_000,
    account_code: "6150",
    account_name: "Lift service",
    account_name_km: null,
    entry_number: "JE270002",
    payments: [],
  },
  {
    id: "b-2",
    bill_number: "SB270002",
    status: "OPEN",
    supplier_name: "Sok Hardware",
    supplier_reference: null,
    bill_date: "2027-02-01",
    due_date: "2027-03-03",
    amount_cents: 14_500,
    still_to_pay_cents: 4_500,
    account_code: "6050",
    account_name: "Repairs and maintenance",
    account_name_km: null,
    entry_number: "JE270005",
    payments: [
      {
        id: "p-1",
        paid_on: "2027-02-05",
        amount_cents: 10_000,
        paid_from_code: "1020",
        paid_from_name: "ABA Bank · USD account",
        paid_from_name_km: null,
        entry_number: "JE270006",
        reversed: false,
        reversal_reason: null,
        reversed_at: null,
        reversed_by_name: null,
        reversal_entry_number: null,
      },
    ],
  },
  {
    id: "b-3",
    bill_number: "SB270003",
    status: "PAID",
    supplier_name: "Kim Paint",
    supplier_reference: null,
    bill_date: "2027-01-05",
    due_date: "2027-02-04",
    amount_cents: 38_000,
    still_to_pay_cents: 0,
    account_code: "6050",
    account_name: "Repairs and maintenance",
    account_name_km: null,
    entry_number: "JE270003",
    payments: [],
  },
];

function fakeApi(extra: Partial<SpendingApi> = {}): SpendingApi {
  return {
    form: vi.fn(() => Promise.resolve(FORM)),
    requests: vi.fn(() => Promise.resolve(REQUESTS)),
    request: vi.fn(() => Promise.resolve(DETAIL)),
    expenses: vi.fn(() => Promise.resolve(EXPENSES)),
    bills: vi.fn(() => Promise.resolve(BILLS)),
    addSupplier: vi.fn(() => Promise.resolve("sup-new")),
    submitRequest: vi.fn(() => Promise.resolve("r-1")),
    decide: vi.fn(() => Promise.resolve("r-1")),
    giveAdvance: vi.fn(() => Promise.resolve("r-1")),
    recordBill: vi.fn(() => Promise.resolve("x-1")),
    payBack: vi.fn(() => Promise.resolve("pb-1")),
    voidRequest: vi.fn(() => Promise.resolve("r-1")),
    recordExpense: vi.fn(() => Promise.resolve({ id: "x-2", waiting: false })),
    expenseHolds: vi.fn(() => Promise.resolve([])),
    decideExpenseHold: vi.fn(() => Promise.resolve("x-2")),
    voidExpense: vi.fn(() => Promise.resolve("x-1")),
    payBill: vi.fn(() => Promise.resolve("p-1")),
    reverseBillPayment: vi.fn(() => Promise.resolve("p-1")),
    bill: fakeBillApi(),
    ...extra,
  };
}

const ACCOUNTANT = new Set([
  "expenses.request",
  "expenses.approve",
  "expenses.record",
  "ledger.read",
]);
const OWNER = new Set([...ACCOUNTANT, "expenses.approve_over_limit"]);
const STAFF = new Set(["expenses.request"]);

function show(
  tab: SpendingTab,
  api: SpendingApi,
  capabilities: ReadonlySet<string> | null = ACCOUNTANT,
  language: "en" | "km" = "en",
) {
  return render(
    <SpendingPage
      active
      actorId={ME}
      api={api}
      capabilities={capabilities}
      language={language}
      propertyId="prop-1"
      tab={tab}
    />,
  );
}

async function press(name: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getByRole("button", { name })).toBeEnabled();
  });
  fireEvent.click(screen.getByRole("button", { name }));
}

/** Adds a bill photo on an Expense form (Accountant AI, DL-281). */
async function addBillPhoto(
  dialog: HTMLElement,
  form: string,
  count = 1,
): Promise<void> {
  fireEvent.change(within(dialog).getByTestId(`bill-${form}-file`), {
    target: { files: [billFile()] },
  });
  await within(dialog).findByRole("img", {
    name: `Bill photo ${String(count)}`,
  });
}

const PHOTO_BILL = {
  photo_ids: ["ph-1"],
  no_bill_reason: null,
  repeat_reason: null,
};

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The last value of each save: its key, a text in the form of a UUID (DL-397). */
const A_KEY: unknown = expect.stringMatching(UUID);

async function rowOf(number: string): Promise<HTMLElement> {
  const link = await screen.findByRole("link", { name: number });
  const row = link.closest("tr");
  if (row === null) throw new Error("no row");
  return row;
}

describe("Expense requests", () => {
  it("TEST-FE-1166 shows the open requests with their next step for the Accountant", async () => {
    show("exreqs", fakeApi());
    expect(
      await screen.findByText(
        "You approve requests up to $100.00. Above that, the Owner approves. You give advances, record bills and reimburse staff.",
      ),
    ).toBeInTheDocument();
    const wait = screen.getByRole("button", {
      name: /^Pending approval: 3/,
    });
    expect(wait).toHaveTextContent("$640.00 · 1 for you");
    expect(
      screen.getByRole("button", { name: /^Outstanding advances: \$60\.00/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /^Owed to staff: \$25\.00/,
      }),
    ).toBeInTheDocument();
    expect(
      within(await rowOf("ER270001")).getByRole("button", { name: "Approve" }),
    ).toBeInTheDocument();
    expect(await rowOf("ER270002")).toHaveTextContent("Pending Owner approval");
    expect(await rowOf("ER270003")).toHaveTextContent("Late");
    expect(
      within(await rowOf("ER270003")).getByRole("button", {
        name: "Record bill",
      }),
    ).toBeInTheDocument();
    expect(
      within(await rowOf("ER270004")).getByRole("button", {
        name: "Reimburse staff",
      }),
    ).toBeInTheDocument();
    expect(await rowOf("ER270005")).toHaveTextContent(
      "Someone else must approve",
    );
    expect(screen.queryByRole("link", { name: "ER270006" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All requests" }));
    expect(await rowOf("ER270006")).toHaveTextContent("Void");
    fireEvent.click(wait);
    expect(screen.queryByRole("link", { name: "ER270003" })).toBeNull();
  });

  it("TEST-FE-1167 lets the Owner approve above the limit and shows Staff only their own", async () => {
    show("exreqs", fakeApi(), OWNER);
    expect(
      within(await rowOf("ER270002")).getByRole("button", { name: "Approve" }),
    ).toBeInTheDocument();
    cleanup();
    show("exreqs", fakeApi(), STAFF);
    expect(
      await screen.findByText(/You see only your own requests\./),
    ).toBeInTheDocument();
    expect(await rowOf("ER270001")).toHaveTextContent("Pending approval");
    expect(await rowOf("ER270004")).toHaveTextContent("Accountant's step");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("TEST-FE-1168 sends a request with its Unit, a new supplier and the advance", async () => {
    const api = fakeApi();
    show("exreqs", api);
    await press("New Expense request");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    expect(dialog).toHaveTextContent("Write why this is needed.");
    expect(dialog).toHaveTextContent(
      "Type the amount, like 12.50 or 1,250.00.",
    );
    expect(api.submitRequest).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Unit"), {
      target: { value: "unit-1" },
    });
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: "Tap leaking" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "60" },
    });
    expect(dialog).toHaveTextContent(
      "Approved by: the Accountant (up to $100.00) or the Owner.",
    );
    fireEvent.change(within(dialog).getByLabelText("Supplier (if known)"), {
      target: { value: "Heng Electric" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(api.submitRequest).toHaveBeenCalledWith(
        "prop-1",
        {
          kind: "REQUEST",
          account_code: "6050",
          description: "Tap leaking",
          reason: "Tap leaking",
          amount_cents: 6_000,
          currency: "USD",
          original_amount_minor: null,
          exchange_rate_record_id: null,
          supplier_id: "sup-new",
          unit_id: "unit-1",
          spent_on: null,
          paid_how: "ADVANCE",
          paid_from_code: null,
          bill: null,
        },
        A_KEY,
      );
    });
    expect(api.addSupplier).toHaveBeenCalledWith(
      "prop-1",
      "Heng Electric",
      A_KEY,
    );
    expect(
      await screen.findByText("ER270001 submitted for approval."),
    ).toBeInTheDocument();
    expect(window.location.hash).toBe("#/exreqs/ER270001");
  });

  it("TEST-FE-1169 sends an Expense report in riel with today's rate and refuses an asset on an expense account", async () => {
    const api = fakeApi();
    show("exreqs", api);
    await press("New Expense report");
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: "Pipe burst at night" },
    });
    fireEvent.change(within(dialog).getByLabelText("Currency"), {
      target: { value: "KHR" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "74,000" },
    });
    expect(dialog).toHaveTextContent("= $18.05 at 4,100 ៛ per $1");
    fireEvent.change(within(dialog).getByLabelText("Paid from"), {
      target: { value: "1030" },
    });
    await addBillPhoto(dialog, "urgent_report");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(api.submitRequest).toHaveBeenCalledWith(
        "prop-1",
        expect.objectContaining({
          kind: "URGENT_REPORT",
          bill: { ...PHOTO_BILL, bill_number: null },
          amount_cents: 1_805,
          currency: "KHR",
          original_amount_minor: 74_000,
          exchange_rate_record_id: "rate-1",
          spent_on: "2027-02-10",
          paid_how: "CASH",
          paid_from_code: "1030",
        }) as unknown,
        A_KEY,
      );
    });
    cleanup();
    window.location.hash = "";
    const again = fakeApi();
    show("exreqs", again);
    await press("New Expense request");
    const second = await screen.findByRole("dialog");
    fireEvent.change(within(second).getByLabelText(/Reason/), {
      target: { value: "New fridge" },
    });
    fireEvent.change(within(second).getByLabelText(/^Amount/), {
      target: { value: "520" },
    });
    fireEvent.click(within(second).getByRole("button", { name: "Send" }));
    expect(second).toHaveTextContent(
      "For $500.00 or more, choose an asset account (business rule).",
    );
    expect(again.submitRequest).not.toHaveBeenCalled();
  });

  it("TEST-FE-1170 approves, gives an advance and records the bill with the entry numbers", async () => {
    const api = fakeApi({
      request: vi.fn(() =>
        Promise.resolve({ ...DETAIL, status: "PAID_OUT" as const }),
      ),
    });
    show("exreqs", api);
    fireEvent.click(
      within(await rowOf("ER270001")).getByRole("button", { name: "Approve" }),
    );
    let dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "$60.00 for Repairs and maintenance. Requested by Chan Sophea.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    expect(await screen.findByText("ER270001 approved.")).toBeInTheDocument();
    expect(api.decide).toHaveBeenCalledWith("prop-1", "r-1", true, null, A_KEY);
    fireEvent.click(
      within(await rowOf("ER270003")).getByRole("button", {
        name: "Record bill",
      }),
    );
    dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Advance given: $60.00.");
    fireEvent.change(within(dialog).getByLabelText(/Bill amount/), {
      target: { value: "50" },
    });
    expect(dialog).toHaveTextContent("Unspent cash returned: $10.00");
    fireEvent.change(within(dialog).getByLabelText("Bill number"), {
      target: { value: "SH-2210" },
    });
    await addBillPhoto(dialog, "bring_bill");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Record bill" }),
    );
    expect(
      await screen.findByText(
        "Bill recorded as expense EX270004. Entry JE270011.",
      ),
    ).toBeInTheDocument();
    expect(api.recordBill).toHaveBeenCalledWith(
      "prop-1",
      "r-3",
      {
        spent_cents: 5_000,
        spent_on: "2027-02-10",
        bill_number: "SH-2210",
        supplier_id: null,
        due_date: null,
        bill: PHOTO_BILL,
      },
      A_KEY,
    );
  });

  it("TEST-FE-1171 pays staff back from the chosen money account with the entry number", async () => {
    const api = fakeApi({
      voidRequest: vi.fn(() =>
        Promise.reject(new LedgerError(422, "This request is already done")),
      ),
      request: vi.fn(() =>
        Promise.resolve({
          ...DETAIL,
          paybacks: [
            {
              paid_on: "2027-02-10",
              amount_cents: 2_500,
              from_code: "1010",
              entry_number: "JE270012",
              by_name: "Sok Chenda",
            },
          ],
        }),
      ),
    });
    show("exreqs", api);
    fireEvent.click(
      within(await rowOf("ER270004")).getByRole("button", {
        name: "Reimburse staff",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Reimburse Chan Sophea: $25.00 · ER270004",
    );
    fireEvent.change(within(dialog).getByLabelText("Pay from"), {
      target: { value: "1020" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Reimburse staff" }),
    );
    expect(
      await screen.findByText("Reimbursed. Entry JE270012."),
    ).toBeInTheDocument();
    expect(api.payBack).toHaveBeenCalledWith(
      "prop-1",
      "r-4",
      "1020",
      "2027-02-10",
      A_KEY,
    );
  });

  it("TEST-FE-1172 opens one request from the address with its steps and entries", async () => {
    window.location.hash = "#/exreqs/ER270003";
    const api = fakeApi();
    show("exreqs", api);
    expect(await screen.findByText("Sent by Chan Sophea")).toBeInTheDocument();
    expect(api.request).toHaveBeenCalledWith("prop-1", "ER270003");
    expect(screen.getByText("Approved by Sok Chenda")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Advance of $60.00 given by Sok Chenda from 1010 · Cash on hand (USD)",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Bill of $50.00 recorded by Sok Chenda"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Unspent cash returned: $10.00"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Entry JE270011" }),
    ).toHaveAttribute("href", "#/journal/JE270011");
    expect(
      screen.getByText(
        "Approved by: the Accountant (up to $100.00) or the Owner.",
      ),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1173 says when a request is not there", async () => {
    window.location.hash = "#/exreqs/ER279999";
    show(
      "exreqs",
      fakeApi({
        request: vi.fn(() => Promise.reject(new LedgerError(404, null))),
      }),
    );
    expect(
      await screen.findByText(
        "This request is not there, or you cannot see it.",
      ),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2773 (UX-01, UX-07, UX-12) one Expense request has the standard record head: Back on top, the number as the page's one heading with its status and summary, and the red Void leftmost of the buttons; the lists draw their head with PageHeader outside the card", async () => {
    window.location.hash = "#/exreqs/ER270003";
    show(
      "exreqs",
      fakeApi({
        request: vi.fn(() =>
          Promise.resolve({ ...DETAIL, status: "APPROVED" as const }),
        ),
      }),
    );
    const title = await screen.findByRole("heading", {
      level: 1,
      name: "ER270003",
    });
    expect(title).toHaveClass("ui-num");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const head = title.closest("header");
    if (head === null) throw new Error("no page header");
    expect(head).toHaveClass("ui-pagehead");
    expect(head.firstElementChild).toBe(
      screen.getByRole("button", { name: "Back to Expense requests" }),
    );
    expect(head.querySelector(".ui-pagehead-sub")).toHaveTextContent(
      "Chan Sophea",
    );
    const buttons = [
      ...(head.querySelector(".ui-pagehead-actions")?.children ?? []),
    ];
    expect(buttons.length).toBeGreaterThan(1);
    expect(at(buttons, 0)).toHaveClass("danger");
    expect(at(buttons, 0)).toHaveTextContent("Void");
    for (const button of buttons.slice(1))
      expect(button).toHaveClass("primary");
    cleanup();

    // UX-09: one filled button, the rightmost. With Record bill and Reimburse staff both there,
    // Record bill, the earlier step of the request, is the rightmost and the filled one.
    show(
      "exreqs",
      fakeApi({
        request: vi.fn(() =>
          Promise.resolve({
            ...DETAIL,
            status: "PAID_OUT" as const,
            owed_to_staff_cents: 2_500,
          }),
        ),
      }),
    );
    const bill = await screen.findByRole("button", { name: "Record bill" });
    const both = [...(bill.parentElement?.children ?? [])];
    expect(both.map((button) => button.textContent)).toEqual([
      "Reimburse staff",
      "Record bill",
    ]);
    expect(bill).toHaveClass("primary");
    expect(at(both, 0)).not.toHaveClass("primary");
    cleanup();

    // The list: the header is not inside the list's card, and Request is its filled button.
    window.location.hash = "#/exreqs";
    show("exreqs", fakeApi());
    const request = await screen.findByRole("button", {
      name: "New Expense request",
    });
    const listHead = request.closest("header");
    expect(listHead).toHaveClass("ui-pagehead");
    expect(listHead?.closest(".ui-card")).toBeNull();
    expect(request.parentElement?.lastElementChild).toBe(request);
    expect(request).toHaveClass("primary");
  });

  it("TEST-FE-1174 void shows a server refusal and keeps the dialog open", async () => {
    window.location.hash = "#/exreqs/ER270001";
    const api = fakeApi({
      request: vi.fn(() => Promise.resolve({ ...DETAIL, ...req({}) })),
      voidRequest: vi.fn(() =>
        Promise.reject(new LedgerError(409, "This request is already done")),
      ),
    });
    show("exreqs", api);
    await press("Void");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Void" }));
    expect(dialog).toHaveTextContent("Write why this is needed.");
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: "Sent twice" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Void" }));
    expect(
      await within(dialog).findByText(
        "This could not be completed: This request is already done",
      ),
    ).toBeInTheDocument();
    expect(api.voidRequest).toHaveBeenCalledWith(
      "prop-1",
      "r-1",
      "Sent twice",
      A_KEY,
    );
  });

  it("TEST-FE-1175 shows Khmer words when the screen is in Khmer", async () => {
    show("exreqs", fakeApi(), ACCOUNTANT, "km");
    expect(await rowOf("ER270001")).toHaveTextContent("ការជួសជុល និងថែទាំ");
    // DL-341: the page head says what the page is for, in one line.
    expect(
      screen.getByText(
        "ស្នើមុនពេលចំណាយ។ ចំណាយបន្ទាន់ ផ្ញើរបាយការណ៍ចំណាយក្រោយ ជាមួយវិក្កយបត្រ។",
      ),
    ).toBeInTheDocument();
  });
});

describe("Expenses", () => {
  it("TEST-FE-1176 lists expenses with their entry, request and pay-later marks", async () => {
    show("expenses", fakeApi());
    expect(
      await screen.findByRole("link", { name: "EX270004" }),
    ).toHaveAttribute("href", "#/journal/JE270011");
    expect(screen.getByRole("link", { name: "ER270003" })).toHaveAttribute(
      "href",
      "#/exreqs/ER270003",
    );
    expect(await rowOf("EX270003")).toHaveTextContent(
      "Pay later (supplier bill)",
    );
  });

  it("TEST-FE-1177 records a bill paid at once and needs a supplier and amount", async () => {
    const api = fakeApi();
    show("expenses", api);
    await press("Record a bill");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(dialog).toHaveTextContent("Type the supplier.");
    expect(dialog).toHaveTextContent(
      "Type the amount, like 12.50 or 1,250.00.",
    );
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "1,177" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Supplier\s?Required$/), {
      target: { value: "sok hardware" },
    });
    fireEvent.change(within(dialog).getByLabelText("Bill number"), {
      target: { value: "EDC 01/2027" },
    });
    await addBillPhoto(dialog, "record_expense");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send to the Owner" }),
    );
    await waitFor(() => {
      expect(api.recordExpense).toHaveBeenCalledWith(
        "prop-1",
        {
          expense_date: "2027-02-10",
          account_code: "6010",
          description: "EDC 01/2027",
          amount_cents: 117_700,
          paid_from_code: "1020",
          supplier_id: "sup-1",
          bill_number: "EDC 01/2027",
          due_date: null,
          unit_id: null,
          bill: PHOTO_BILL,
          note: null,
        },
        A_KEY,
      );
    });
    expect(api.addSupplier).not.toHaveBeenCalled();
    expect(
      await screen.findByText("Expense EX270003 recorded. Entry JE270009."),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1178 hides Record a bill without the right", async () => {
    show("expenses", fakeApi(), new Set(["ledger.read"]));
    await screen.findByRole("link", { name: "EX270004" });
    expect(screen.queryByRole("button", { name: "Record a bill" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Void" })).toBeNull();
  });

  it("TEST-FE-1209 voids an expense with a reason and shows the reversing entry", async () => {
    const voided: ExpenseRow = {
      ...at(EXPENSES, 0),
      status: "VOID",
      void_reason: "Recorded twice",
      voided_by_name: "Sok Chenda",
      voided_at: "2027-02-10T03:00:00+00:00",
      void_entry_number: "JE270020",
    };
    const expenses = vi
      .fn<SpendingApi["expenses"]>()
      .mockResolvedValueOnce(EXPENSES)
      .mockResolvedValue([voided, at(EXPENSES, 1)]);
    const api = fakeApi({ expenses });
    show("expenses", api);
    await screen.findByRole("link", { name: "EX270004" });
    expect(
      screen.getByText("Reverse the payments of bill SB270001 first"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Void" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Sok Hardware · $50.00 · paid from 1400 · Staff advances",
    );
    expect(dialog).toHaveTextContent("1400 · debit $50.00");
    expect(dialog).toHaveTextContent("6050 · credit $50.00");
    fireEvent.click(within(dialog).getByRole("button", { name: "Void" }));
    expect(
      await within(dialog).findByText("Enter a reason."),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "Recorded twice" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Void" }));
    expect(
      await screen.findByText("EX270004 voided. Reversing entry JE270020."),
    ).toBeInTheDocument();
    expect(api.voidExpense).toHaveBeenCalledWith(
      "prop-1",
      "x-1",
      "Recorded twice",
      A_KEY,
    );
    expect(
      await screen.findByText(/^Voided by Sok Chenda · .* · Recorded twice$/),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2890 (UX-10, UX-11) Void on Expenses and on an Expense request, and Reverse payment on Supplier bills: each dialog's button is red and rightmost, with Cancel to its left and no filled button", async () => {
    const places: [
      place: string,
      button: string,
      open: () => Promise<HTMLElement>,
    ][] = [
      [
        "Expenses, Void",
        "Void",
        () => {
          show("expenses", fakeApi());
          return openFromRow("EX270004", "Void");
        },
      ],
      [
        "Expense request ER270001, Void",
        "Void",
        async () => {
          window.location.hash = "#/exreqs/ER270001";
          show(
            "exreqs",
            fakeApi({
              request: vi.fn(() => Promise.resolve({ ...DETAIL, ...req({}) })),
            }),
          );
          await press("Void");
          return screen.findByRole("dialog");
        },
      ],
      [
        "Supplier bills, Reverse payment",
        "Reverse payment",
        () => {
          show("bills", fakeApi());
          return openFromRow("SB270002", "Reverse payment");
        },
      ],
    ];
    for (const [place, button, open] of places) {
      cleanup();
      window.location.hash = "";
      const dialog = await open();
      const found = dialogRow(dialog);
      expect
        .soft(
          found,
          `${place}: the buttons must be Cancel, then a red ${button}, with no filled button; found ${found.join(" | ")}`,
        )
        .toEqual(["plain: Cancel", `red: ${button}`]);
    }
  });

  it("TEST-FE-2801 Expenses: a list longer than 80 rows says how many of how many it shows, Show more adds 80 rows, and 500 rows from the server are never called the total", async () => {
    const NOT_SHOWN = "not shown";
    const expenseNumbers = /^EX\d{6}$/;
    const posted = (count: number): ExpenseRow[] =>
      Array.from({ length: count }, (_item, index) => ({
        ...at(EXPENSES, 0),
        id: `x-${String(count - index)}`,
        expense_number: `EX27${String(count - index).padStart(4, "0")}`,
        entry_number: `JE27${String(count - index).padStart(4, "0")}`,
        request_number: null,
      }));
    const open = async (
      count: number,
      holds: ExpenseHold[] = [],
      language: "en" | "km" = "en",
    ) => {
      cleanup();
      show(
        "expenses",
        fakeApi({
          expenses: vi.fn(() => Promise.resolve(posted(count))),
          expenseHolds: vi.fn(() => Promise.resolve(holds)),
        }),
        ACCOUNTANT,
        language,
      );
      await screen.findAllByText(expenseNumbers);
      if (holds.length > 0) await screen.findByText("EDC-0127");
    };
    const more = (name: string) => screen.queryByRole("button", { name });
    const page = (countLine = /^Showing /, moreName = "Show more") => ({
      "expense rows": String(screen.queryAllByText(expenseNumbers).length),
      "the count": textOf(countLine),
      "Show more": more(moreName) === null ? NOT_SHOWN : "shown",
    });
    /** Presses Show more when it is there; the checks after it name what is still missing. */
    const pressMore = () => {
      const button = more("Show more");
      if (button !== null) fireEvent.click(button);
    };

    // 1. 95 expenses and 1 that waits for the Owner: the waiting one is not counted.
    const withWaiting = () => ({
      ...page(),
      "the waiting expense": textOf(/^EDC-0127$/),
    });
    await open(95, [hold({})]);
    compare("Expenses with 95 posted expenses", withWaiting(), {
      "expense rows": "80",
      "the count": "Showing 80 of 95 expenses",
      "Show more": "shown",
      "the waiting expense": "EDC-0127",
    });
    pressMore();
    compare(
      "Expenses with 95 posted expenses, after Show more",
      withWaiting(),
      {
        "expense rows": "95",
        "the count": "Showing 95 of 95 expenses",
        "Show more": NOT_SHOWN,
        "the waiting expense": "EDC-0127",
      },
    );

    // 2. The same list in Khmer, with Latin digits.
    await open(95, [], "km");
    compare(
      "Expenses with 95 posted expenses, in Khmer",
      page(/^បង្ហាញ .*ចំណាយ/, "បង្ហាញបន្ថែម"),
      {
        "expense rows": "80",
        "the count": "បង្ហាញ 80 ក្នុងចំណោមចំណាយ 95",
        "Show more": "shown",
      },
    );

    // 3. 500 expenses, the most the server sends: there may be more, so 500 is not the total.
    const newest = (shown: string) =>
      `Showing ${shown} of the newest 500 expenses. There may be older ones that are not in this list.`;
    const atLimit = () => ({
      ...page(),
      "500 as the total": textOf(/of 500 expenses/),
    });
    await open(500);
    compare("Expenses with 500 posted expenses", atLimit(), {
      "expense rows": "80",
      "the count": newest("80"),
      "Show more": "shown",
      "500 as the total": NOT_SHOWN,
    });
    pressMore();
    compare("Expenses with 500 posted expenses, after Show more", atLimit(), {
      "expense rows": "160",
      "the count": newest("160"),
      "Show more": "shown",
      "500 as the total": NOT_SHOWN,
    });

    // 4. 80 expenses fit: the page says nothing new.
    await open(80);
    compare("Expenses with 80 posted expenses", page(), {
      "expense rows": "80",
      "the count": NOT_SHOWN,
      "Show more": NOT_SHOWN,
    });
  });
});

describe("Supplier bills", () => {
  it("TEST-FE-1179 shows bills to pay with late days and paid bills", async () => {
    show("bills", fakeApi());
    expect(
      await screen.findByRole("button", { name: /^Still to pay: \$265\.00/ }),
    ).toBeInTheDocument();
    const late = screen.getByRole("button", {
      name: /^Overdue: \$220\.00/,
    });
    expect(screen.getByText("SB270001").closest("tr")).toHaveTextContent(
      "11 days overdue",
    );
    expect(screen.getByText("SB270002").closest("tr")).toHaveTextContent(
      "Not yet due",
    );
    fireEvent.click(late);
    expect(screen.queryByText("SB270002")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Paid: 1/ }));
    expect(screen.getByText("SB270003").closest("tr")).toHaveTextContent(
      "Paid",
    );
  });

  it("TEST-FE-1180 pays a bill in part and not more than is left", async () => {
    const api = fakeApi();
    show("bills", api);
    await screen.findByText("SB270002");
    const row = screen.getByText("SB270002").closest("tr");
    if (row === null) throw new Error("no row");
    fireEvent.click(within(row).getByRole("button", { name: "Pay" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Sok Hardware · Balance due $45.00");
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "50" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Pay" }));
    expect(dialog).toHaveTextContent("You can pay $45.00 or less.");
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "20" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Pay" }));
    await waitFor(() => {
      expect(api.payBill).toHaveBeenCalledWith(
        "prop-1",
        "b-2",
        {
          from_code: "1020",
          paid_on: "2027-02-10",
          amount_cents: 2_000,
        },
        A_KEY,
      );
    });
    expect(
      await screen.findByText("Bill SB270002 paid. Entry JE270006."),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1181 adds a supplier bill to pay later with its due date", async () => {
    const api = fakeApi();
    show("bills", api);
    await press("Add supplier bill");
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Supplier\s?Required$/), {
      target: { value: "Lift Care Co." },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "220" },
    });
    fireEvent.change(within(dialog).getByLabelText("Bill number"), {
      target: { value: "LC-0931" },
    });
    await addBillPhoto(dialog, "supplier_bill");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send to the Owner" }),
    );
    await waitFor(() => {
      expect(api.recordExpense).toHaveBeenCalledWith(
        "prop-1",
        {
          expense_date: "2027-02-10",
          account_code: "6010",
          description: "LC-0931",
          amount_cents: 22_000,
          paid_from_code: null,
          supplier_id: "sup-new",
          bill_number: "LC-0931",
          due_date: "2027-03-12",
          unit_id: null,
          bill: PHOTO_BILL,
          note: null,
        },
        A_KEY,
      );
    });
    expect(
      await screen.findByText("Supplier bill SB270001 added. Entry JE270009."),
    ).toBeInTheDocument();
    expect(
      at(screen.getAllByRole("button", { name: "Pay" }), 0),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1211 adds a new supplier once when the app refuses the first save", async () => {
    const recordExpense = vi
      .fn<SpendingApi["recordExpense"]>()
      .mockRejectedValueOnce(
        new LedgerError(422, "Account 6010 cannot take an expense"),
      )
      .mockResolvedValue({ id: "x-2", waiting: false });
    const api = fakeApi({ recordExpense });
    show("bills", api);
    await press("Add supplier bill");
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Supplier\s?Required$/), {
      target: { value: "Mattress" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "50" },
    });
    await addBillPhoto(dialog, "supplier_bill");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText(/Account 6010 cannot take an expense/),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(recordExpense).toHaveBeenCalledTimes(2);
    });
    expect(api.addSupplier).toHaveBeenCalledTimes(1);
    expect(recordExpense.mock.calls[1]?.[1].supplier_id).toBe("sup-new");
  });

  it("TEST-FE-1212 shows that the bills could not be read again instead of the old list", async () => {
    const bills = vi
      .fn<SpendingApi["bills"]>()
      .mockResolvedValueOnce([])
      .mockRejectedValue(new LedgerError(500, null));
    const api = fakeApi({ bills });
    show("bills", api);
    expect(
      await screen.findByText("No supplier bills here."),
    ).toBeInTheDocument();
    await press("Add supplier bill");
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Supplier\s?Required$/), {
      target: { value: "Marady" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "50" },
    });
    await addBillPhoto(dialog, "supplier_bill");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("This list could not be loaded. Try again."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No supplier bills here."),
    ).not.toBeInTheDocument();
  });

  it("TEST-FE-1210 shows each payment under its bill and reverses one with a reason", async () => {
    const reversedBills: SupplierBill[] = BILLS.map((bill) =>
      bill.id === "b-2"
        ? {
            ...bill,
            still_to_pay_cents: bill.amount_cents,
            payments: bill.payments.map((payment) => ({
              ...payment,
              reversed: true,
              reversal_reason: "Paid twice",
              reversed_at: "2027-02-10T03:00:00+00:00",
              reversed_by_name: "Kompheak",
              reversal_entry_number: "JE270021",
            })),
          }
        : bill,
    );
    const bills = vi
      .fn<SpendingApi["bills"]>()
      .mockResolvedValueOnce(BILLS)
      .mockResolvedValue(reversedBills);
    const api = fakeApi({ bills });
    show("bills", api);
    await screen.findByText("SB270002");
    const row = screen.getByText("SB270002").closest("tr");
    if (row === null) throw new Error("no row");
    expect(row).toHaveTextContent(
      "Paid $100.00 on 05/02/2027 from 1020 · ABA Bank · USD account",
    );
    fireEvent.click(
      within(row).getByRole("button", { name: "Reverse payment" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("1020 · debit $100.00");
    expect(dialog).toHaveTextContent("2010 · credit $100.00");
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "Paid twice" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Reverse payment" }),
    );
    expect(
      await screen.findByText("Payment on SB270002 reversed. Entry JE270021."),
    ).toBeInTheDocument();
    expect(api.reverseBillPayment).toHaveBeenCalledWith(
      "prop-1",
      "p-1",
      "Paid twice",
      A_KEY,
    );
    expect(
      await screen.findByText(/Reversed by Kompheak · .* · Paid twice/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reverse payment" }),
    ).toBeNull();
  });
});

// Accountant AI step 3 (DL-281): the bill on the Expense forms.

/** What the AI read from a bill that matches this test's supplier, Unit and day. */
const SHOP_READ: BillRead = {
  ...READ,
  supplier_name: "Sok Hardware",
  bill_date: "2027-02-09",
  unit_id: "unit-1",
  unit_number: "U205",
};

const SEEN: RepeatedBill = {
  kind: "EXPENSE",
  id: "x-9",
  number: "EX270002",
  spent_on: "2027-02-09",
  amount_cents: 250,
  currency: "USD",
  original_amount_minor: null,
  supplier_name: "Sok Hardware",
  why: "SAME_SUPPLIER_AMOUNT",
};

function labelOf(field: HTMLElement): HTMLElement {
  const label = (field as HTMLInputElement).labels?.[0];
  if (label === undefined) throw new Error("no label");
  return label;
}

async function newReport(api: SpendingApi): Promise<HTMLElement> {
  show("exreqs", api);
  await press("New Expense report");
  return screen.findByRole("dialog");
}

/** Types the parts the AI never fills, so the report can be sent. */
function typeReport(dialog: HTMLElement, amount = "2.50"): void {
  fireEvent.change(within(dialog).getByLabelText(/Reason/), {
    target: { value: "Tap washers for U205" },
  });
  fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
    target: { value: amount },
  });
}

async function readTheBill(dialog: HTMLElement): Promise<void> {
  fireEvent.click(
    await within(dialog).findByRole("button", { name: "Read the bill" }),
  );
}

describe("Bill on the Expense forms", () => {
  afterEach(() => {
    READING_POLL.ms = 2000;
    READING_POLL.giveUpMs = 120_000;
  });

  it("TEST-FE-2456 reads the bill of an Expense report, marks each filled field AI read and sends the bill number", async () => {
    const bill = fakeBillApi({
      askReading: vi.fn(() => Promise.resolve(reading("DONE", SHOP_READ))),
    });
    const api = fakeApi({ bill });
    const dialog = await newReport(api);
    expect(dialog).toHaveTextContent(
      "Take a photo of the bill. The AI fills the form, and you check it.",
    );
    expect(
      within(dialog).queryByRole("button", { name: "Read the bill" }),
    ).toBeNull();
    await addBillPhoto(dialog, "urgent_report");
    expect(
      within(dialog).getByRole("link", { name: "Open the photo" }),
    ).toHaveAttribute(
      "href",
      "/api/v1/properties/prop-1/ledger/bill-photos/ph-1",
    );
    await readTheBill(dialog);
    expect(
      await within(dialog).findByText(
        "The AI read 6 fields. Check each one against the photo.",
      ),
    ).toBeInTheDocument();
    expect(bill.askReading).toHaveBeenCalledWith(
      "prop-1",
      "ph-1",
      "URGENT_REPORT",
    );
    const day = within(dialog).getByLabelText(/^Date spent/, {
      selector: "input",
    });
    const purpose = within(dialog).getByLabelText(/^Purpose/);
    const unit = within(dialog).getByLabelText(/^Unit/);
    const amount = within(dialog).getByLabelText(/^Amount/);
    const supplier = within(dialog).getByLabelText(/^Supplier/);
    const number = within(dialog).getByLabelText(/^Bill number/);
    // The date box shows the new day once the field has drawn again.
    await waitFor(() => {
      expect(day).toHaveValue("09/02/2027");
    });
    expect(purpose).toHaveValue("6050");
    expect(unit).toHaveValue("unit-1");
    expect(amount).toHaveValue("2.50");
    expect(supplier).toHaveValue("Sok Hardware");
    expect(number).toHaveValue("A-1182");
    for (const field of [day, purpose, unit, amount, supplier, number]) {
      expect(labelOf(field)).toHaveTextContent("AI read");
    }
    expect(dialog).toHaveTextContent(
      "AI suggested this account because: tap washers are repair parts",
    );
    expect(dialog).toHaveTextContent("From the bill: Tap washer x2");
    // The AI never fills why the money was spent.
    expect(within(dialog).getByLabelText(/Reason/)).toHaveValue("");
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: "Tap washers for U205" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(api.submitRequest).toHaveBeenCalledWith(
        "prop-1",
        expect.objectContaining({
          kind: "URGENT_REPORT",
          account_code: "6050",
          unit_id: "unit-1",
          amount_cents: 250,
          currency: "USD",
          supplier_id: "sup-1",
          spent_on: "2027-02-09",
          bill: {
            photo_ids: ["ph-1"],
            no_bill_reason: null,
            repeat_reason: null,
            bill_number: "A-1182",
          },
        }) as unknown,
        A_KEY,
      );
    });
    expect(bill.repeated).toHaveBeenCalledWith("prop-1", {
      currency: "USD",
      spent_on: "2027-02-09",
      supplier_id: "sup-1",
      amount_cents: 250,
      riel_amount: null,
      bill_number: "A-1182",
      skip_request: null,
      skip_expense: null,
    });
  });

  it("TEST-FE-2457 takes the AI read mark off a field the person changes and keeps the others", async () => {
    const bill = fakeBillApi({
      askReading: vi.fn(() => Promise.resolve(reading("DONE", SHOP_READ))),
    });
    const dialog = await newReport(fakeApi({ bill }));
    await addBillPhoto(dialog, "urgent_report");
    await readTheBill(dialog);
    await within(dialog).findByText(
      "The AI read 6 fields. Check each one against the photo.",
    );
    const amount = within(dialog).getByLabelText(/^Amount/);
    fireEvent.change(amount, { target: { value: "3.00" } });
    expect(labelOf(amount)).not.toHaveTextContent("AI read");
    const number = within(dialog).getByLabelText(/^Bill number/);
    fireEvent.change(number, { target: { value: "A-1183" } });
    expect(labelOf(number)).not.toHaveTextContent("AI read");
    fireEvent.change(within(dialog).getByLabelText(/^Purpose/), {
      target: { value: "6010" },
    });
    expect(
      labelOf(within(dialog).getByLabelText(/^Purpose/)),
    ).not.toHaveTextContent("AI read");
    expect(dialog).not.toHaveTextContent("AI suggested this account");
    expect(
      labelOf(within(dialog).getByLabelText(/^Supplier/)),
    ).toHaveTextContent("AI read");
    expect(
      labelOf(
        within(dialog).getByLabelText(/^Date spent/, { selector: "input" }),
      ),
    ).toHaveTextContent("AI read");
  });

  it("TEST-FE-2458 needs a bill photo or No bill with a reason before an Expense report is sent", async () => {
    const api = fakeApi();
    const dialog = await newReport(api);
    typeReport(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    expect(dialog).toHaveTextContent(
      "Add a photo of the bill, or choose No bill and write why.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "No bill" }));
    expect(dialog).toHaveTextContent(
      "No bill. The approver sees this mark and your reason.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    expect(dialog).toHaveTextContent("Write why there is no bill.");
    expect(api.submitRequest).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "I have a bill after all" }),
    );
    expect(
      within(dialog).getByRole("button", { name: "Add photo" }),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "No bill" }));
    fireEvent.change(within(dialog).getByLabelText(/^Why is there no bill/), {
      target: { value: "Street seller, no bill" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(api.submitRequest).toHaveBeenCalledWith(
        "prop-1",
        expect.objectContaining({
          bill: {
            photo_ids: [],
            no_bill_reason: "Street seller, no bill",
            repeat_reason: null,
            bill_number: null,
          },
        }) as unknown,
        A_KEY,
      );
    });
  });

  it("TEST-FE-2459 warns about a bill entered already and sends it only with a reason", async () => {
    const bill = fakeBillApi({
      repeated: vi.fn(() => Promise.resolve([SEEN])),
    });
    const api = fakeApi({ bill });
    const dialog = await newReport(api);
    typeReport(dialog);
    fireEvent.change(within(dialog).getByLabelText(/^Supplier/), {
      target: { value: "Sok Hardware" },
    });
    await addBillPhoto(dialog, "urgent_report");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    expect(
      await within(dialog).findByText("This bill looks entered already."),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "EX270002 on 09/02/2027: Sok Hardware, $2.50 (same supplier and amount)",
    );
    expect(api.submitRequest).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    expect(
      await within(dialog).findByText("Write why you send this bill again."),
    ).toBeInTheDocument();
    expect(api.submitRequest).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/^Why send it again/), {
      target: { value: "Two washers bought twice the same day" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(api.submitRequest).toHaveBeenCalledWith(
        "prop-1",
        expect.objectContaining({
          bill: {
            photo_ids: ["ph-1"],
            no_bill_reason: null,
            repeat_reason: "Two washers bought twice the same day",
            bill_number: null,
          },
        }) as unknown,
        A_KEY,
      );
    });
  });

  it("TEST-FE-2460 shows the warning when the app finds the same bill at the last moment", async () => {
    const repeated = vi
      .fn<SpendingApi["bill"]["repeated"]>()
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ ...SEEN, why: "SAME_BILL_NUMBER" }]);
    const api = fakeApi({
      bill: fakeBillApi({ repeated }),
      submitRequest: vi.fn(() =>
        Promise.reject(
          new LedgerError(
            422,
            "This bill looks entered already",
            "BILL_REPEATED",
          ),
        ),
      ),
    });
    const dialog = await newReport(api);
    typeReport(dialog);
    await addBillPhoto(dialog, "urgent_report");
    fireEvent.change(within(dialog).getByLabelText(/^Bill number/), {
      target: { value: "A-1182" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    expect(
      await within(dialog).findByText("This bill looks entered already."),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent("(same bill number)");
    expect(repeated).toHaveBeenCalledTimes(2);
    expect(
      within(dialog).getByLabelText(/^Why send it again/),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2461 waits for the reading, and says so in plain words when the AI cannot read, is off or used its limit", async () => {
    READING_POLL.ms = 1;
    const later = vi
      .fn<SpendingApi["bill"]["reading"]>()
      .mockResolvedValueOnce(reading("READING"))
      .mockResolvedValue(reading("DONE", SHOP_READ));
    const waiting = fakeBillApi({
      askReading: vi.fn(() => Promise.resolve(reading("WAITING"))),
      reading: later,
    });
    let dialog = await newReport(fakeApi({ bill: waiting }));
    await addBillPhoto(dialog, "urgent_report");
    await readTheBill(dialog);
    expect(
      await within(dialog).findByText(
        "The AI read 6 fields. Check each one against the photo.",
      ),
    ).toBeInTheDocument();
    expect(later).toHaveBeenCalledWith("prop-1", "rd-1");
    expect(later).toHaveBeenCalledTimes(2);
    const cases: [SpendingApi["bill"]["askReading"], string][] = [
      [
        vi.fn(() => Promise.resolve(reading("UNREADABLE"))),
        "Could not read this bill. Please type it. The photo stays attached.",
      ],
      [
        vi.fn(() => Promise.resolve(reading("LIMIT"))),
        "AI limit reached, please type it. The photo stays attached.",
      ],
      [
        vi.fn(() => Promise.resolve(reading("OFF"))),
        "The Accountant AI is off. Please type it. The photo stays attached.",
      ],
      [
        vi.fn(() => Promise.reject(new LedgerError(503, null))),
        "Could not read this bill. Please type it. The photo stays attached.",
      ],
    ];
    for (const [askReading, words] of cases) {
      cleanup();
      window.location.hash = "";
      dialog = await newReport(fakeApi({ bill: fakeBillApi({ askReading }) }));
      await addBillPhoto(dialog, "urgent_report");
      await readTheBill(dialog);
      expect(await within(dialog).findByText(words)).toBeInTheDocument();
      expect(
        within(dialog).getByRole("img", { name: "Bill photo 1" }),
      ).toBeInTheDocument();
      expect(within(dialog).getByLabelText(/^Amount/)).toHaveValue("");
    }
    cleanup();
    window.location.hash = "";
    READING_POLL.giveUpMs = 0;
    dialog = await newReport(
      fakeApi({
        bill: fakeBillApi({
          askReading: vi.fn(() => Promise.resolve(reading("WAITING"))),
          reading: vi.fn(() => Promise.resolve(reading("READING"))),
        }),
      }),
    );
    await addBillPhoto(dialog, "urgent_report");
    await readTheBill(dialog);
    expect(
      await within(dialog).findByText(
        "The AI has not answered yet. Please type it. The photo stays attached.",
      ),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2462 adds photos without the AI when it is off, refuses a wrong file and says why an upload failed", async () => {
    const bill = fakeBillApi({
      state: vi.fn(() =>
        Promise.resolve({ enabled: false, limit_used: false }),
      ),
    });
    let dialog = await newReport(fakeApi({ bill }));
    expect(
      await within(dialog).findByText(
        "Add a photo of the bill. It stays with the record.",
      ),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByTestId("bill-urgent_report-file"), {
      target: { files: [billFile("bill.gif", "image/gif")] },
    });
    expect(
      await within(dialog).findByText("Use a JPG, PNG, WebP or PDF file."),
    ).toBeInTheDocument();
    expect(bill.addPhoto).not.toHaveBeenCalled();
    await addBillPhoto(dialog, "urgent_report");
    await addBillPhoto(dialog, "urgent_report", 2);
    expect(
      within(dialog).queryByRole("button", { name: "Read the bill" }),
    ).toBeNull();
    fireEvent.click(
      at(within(dialog).getAllByRole("button", { name: "Remove" }), 0),
    );
    expect(
      within(dialog).queryByRole("img", { name: "Bill photo 2" }),
    ).toBeNull();
    expect(
      within(dialog).getByRole("img", { name: "Bill photo 1" }),
    ).toHaveAttribute(
      "src",
      "/api/v1/properties/prop-1/ledger/bill-photos/ph-2",
    );
    cleanup();
    window.location.hash = "";
    dialog = await newReport(
      fakeApi({
        bill: fakeBillApi({
          state: vi.fn(() =>
            Promise.resolve({ enabled: true, limit_used: true }),
          ),
          addPhoto: vi
            .fn<SpendingApi["bill"]["addPhoto"]>()
            .mockRejectedValueOnce(new LedgerError(422, "The file is too big"))
            .mockResolvedValue({ id: "ph-5", width: 800, height: 600 }),
        }),
      }),
    );
    fireEvent.change(within(dialog).getByTestId("bill-urgent_report-file"), {
      target: { files: [billFile()] },
    });
    expect(
      await within(dialog).findByText(
        "The photo could not be added. The file is too big",
      ),
    ).toBeInTheDocument();
    await addBillPhoto(dialog, "urgent_report");
    expect(
      await within(dialog).findByRole("button", { name: "Read the bill" }),
    ).toBeDisabled();
    expect(dialog).toHaveTextContent(
      "AI limit reached, please type it. The photo stays attached.",
    );
  });

  it("TEST-FE-2463 reads a riel bill brought back for an advance at the form's rate", async () => {
    const bill = fakeBillApi({
      askReading: vi.fn(() =>
        Promise.resolve(
          reading("DONE", {
            ...SHOP_READ,
            currency: "KHR",
            total_minor: 205_000,
            bill_number: "SH-2210",
          }),
        ),
      ),
    });
    const api = fakeApi({ bill });
    show("exreqs", api);
    fireEvent.click(
      within(await rowOf("ER270003")).getByRole("button", {
        name: "Record bill",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Record bill" }),
    );
    expect(dialog).toHaveTextContent(
      "Add a photo of the bill, or choose No bill and write why.",
    );
    expect(api.recordBill).not.toHaveBeenCalled();
    await addBillPhoto(dialog, "bring_bill");
    await readTheBill(dialog);
    await within(dialog).findByText(
      "The AI read 6 fields. Check each one against the photo.",
    );
    expect(bill.askReading).toHaveBeenCalledWith(
      "prop-1",
      "ph-1",
      "BRING_BILL",
    );
    const amount = within(dialog).getByLabelText(/Bill amount/);
    expect(amount).toHaveValue("50.00");
    expect(labelOf(amount)).toHaveTextContent("AI read");
    expect(within(dialog).getByLabelText(/^Bill number/)).toHaveValue(
      "SH-2210",
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Record bill" }),
    );
    await waitFor(() => {
      expect(api.recordBill).toHaveBeenCalledWith(
        "prop-1",
        "r-3",
        {
          spent_cents: 5_000,
          spent_on: "2027-02-10",
          bill_number: "SH-2210",
          supplier_id: null,
          due_date: null,
          bill: PHOTO_BILL,
        },
        A_KEY,
      );
    });
    expect(bill.repeated).toHaveBeenCalledWith(
      "prop-1",
      expect.objectContaining({
        skip_request: "r-3",
        amount_cents: 5_000,
      }) as unknown,
    );
  });

  it("TEST-FE-2464 reads a supplier bill to pay later, leaves its due date empty with a line that says to type it from the bill, and saves it only with the due date that is typed; a due date typed before the read stays", async () => {
    const aBill = () =>
      fakeBillApi({
        askReading: vi.fn(() =>
          Promise.resolve(
            reading("DONE", {
              ...SHOP_READ,
              account_code: "6010",
              total_minor: 22_000,
              bill_number: "LC-0931",
            }),
          ),
        ),
      });

    // 0. A due date the person typed before the read stays.
    show("bills", fakeApi({ bill: aBill() }));
    await press("Add supplier bill");
    const early = await screen.findByRole("dialog");
    const typedDue = within(early).getByLabelText<HTMLInputElement>(
      /^Due date/,
      { selector: "input" },
    );
    fireEvent.change(typedDue, { target: { value: "22/02/2027" } });
    await addBillPhoto(early, "supplier_bill");
    // The set-up: the box holds the typed day until the read.
    expect(typedDue).toHaveValue("22/02/2027");
    await readTheBill(early);
    await waitFor(() => {
      expect(
        within(early).getByLabelText(/^Bill date/, { selector: "input" }),
      ).toHaveValue("09/02/2027");
    });
    expect
      .soft(
        typedDue.value,
        `Add supplier bill: Due date 22/02/2027, typed before the read, is ${typedDue.value === "" ? "empty" : typedDue.value} after the read; expected 22/02/2027`,
      )
      .toBe("22/02/2027");
    cleanup();
    window.location.hash = "";

    const bill = aBill();
    const api = fakeApi({ bill });
    show("bills", api);
    await press("Add supplier bill");
    const dialog = await screen.findByRole("dialog");
    await addBillPhoto(dialog, "supplier_bill");
    await readTheBill(dialog);
    await within(dialog).findByText(
      "The AI read 6 fields. Check each one against the photo.",
    );
    expect(bill.askReading).toHaveBeenCalledWith(
      "prop-1",
      "ph-1",
      "SUPPLIER_BILL",
    );
    const boxOf = (label: RegExp) =>
      within(dialog).getByLabelText<HTMLInputElement>(label, {
        selector: "input",
      });
    const day = boxOf(/^Bill date/);
    const due = boxOf(/^Due date/);
    // The date boxes show the new days once the fields have drawn again.
    await waitFor(() => {
      expect(day).toHaveValue("09/02/2027");
    });

    // 1. The AI does not read a due date, so the app makes none up.
    expect
      .soft(
        due.value,
        `Add supplier bill: Due date after the read is ${due.value}${due.value === "11/03/2027" ? ", the bill date plus 30 days" : ""}; expected empty`,
      )
      .toBe("");
    const line =
      "The AI does not read the due date. Type it from the bill. If the bill shows none, use 30 days after the bill date.";
    expect
      .soft(
        due.closest(".ui-field")?.textContent,
        `Add supplier bill: the line "${line}" is not under the empty Due date`,
      )
      .toContain(line);

    // 2. A change of the bill date makes none up either.
    fireEvent.change(day, { target: { value: "08/02/2027" } });
    await waitFor(() => {
      expect(day).toHaveValue("08/02/2027");
    });
    expect
      .soft(
        due.value,
        `Add supplier bill: Due date after the read and a change of the bill date is ${due.value}; expected empty`,
      )
      .toBe("");

    // 3. The bill is saved only with a due date, the one the person types.
    const send = () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Send to the Owner" }),
      );
    };
    const refused = () =>
      within(dialog).queryByText(
        "The due date must be on or after the bill date.",
      ) !== null;
    send();
    await waitFor(() => {
      expect(
        refused() || vi.mocked(api.recordExpense).mock.calls.length > 0,
        "Add supplier bill: the press is not refused and sends nothing",
      ).toBe(true);
    });
    expect(
      api.recordExpense,
      "Add supplier bill: the bill is sent before a due date is typed",
    ).not.toHaveBeenCalled();
    fireEvent.change(due, { target: { value: "22/02/2027" } });
    send();
    await waitFor(() => {
      expect(api.recordExpense).toHaveBeenCalledWith(
        "prop-1",
        {
          expense_date: "2027-02-08",
          account_code: "6010",
          description: "LC-0931",
          amount_cents: 22_000,
          paid_from_code: null,
          supplier_id: "sup-1",
          bill_number: "LC-0931",
          due_date: "2027-02-22",
          unit_id: null,
          bill: PHOTO_BILL,
          note: null,
        },
        A_KEY,
      );
    });
  });

  it("TEST-FE-2895 when the total of a bill cannot fill the amount, Record a bill, Add supplier bill, Record bill and New Expense report say why after the read: no riel rate, or no clear total; a total that is not used is not counted as a field that was read", async () => {
    const NO_RATE =
      "The bill says 48,000 ៛. There is no riel rate, so the app cannot fill the amount. Please type it in dollars.";
    const NO_TOTAL =
      "No clear total was read from this bill. Please type the amount.";
    const noRate = {
      what: "riel with no rate",
      total: 48_000,
      says: NO_RATE,
      other: NO_TOTAL,
    };
    const noTotal = {
      what: "no total",
      total: null,
      says: NO_TOTAL,
      other: NO_RATE,
    };
    const openWith =
      (tab: SpendingTab, button: string) => async (api: SpendingApi) => {
        show(tab, api);
        await press(button);
        return screen.findByRole("dialog");
      };
    const forms = [
      {
        name: "Record a bill",
        photo: "record_expense",
        amount: /^Amount/,
        open: openWith("expenses", "Record a bill"),
        cases: [noRate, noTotal],
      },
      {
        name: "Add supplier bill",
        photo: "supplier_bill",
        amount: /^Amount/,
        open: openWith("bills", "Add supplier bill"),
        cases: [noRate, noTotal],
      },
      {
        name: "Record bill",
        photo: "bring_bill",
        amount: /^Bill amount/,
        open: async (api: SpendingApi) => {
          show("exreqs", api);
          fireEvent.click(
            within(await rowOf("ER270003")).getByRole("button", {
              name: "Record bill",
            }),
          );
          return screen.findByRole("dialog");
        },
        cases: [noRate, noTotal],
      },
      {
        // It keeps the riel amount, so it needs no rate.
        name: "New Expense report",
        photo: "urgent_report",
        amount: /^Amount/,
        open: newReport,
        cases: [noTotal],
      },
    ];
    for (const form of forms)
      for (const { what, total, says, other } of form.cases) {
        cleanup();
        window.location.hash = "";
        const where = `${form.name}, ${what}`;
        const dialog = await form.open(
          fakeApi({
            form: vi.fn(() => Promise.resolve({ ...FORM, rate: null })),
            bill: fakeBillApi({
              askReading: vi.fn(() =>
                Promise.resolve(
                  reading("DONE", {
                    ...SHOP_READ,
                    currency: "KHR",
                    total_minor: total,
                  }),
                ),
              ),
            }),
          }),
        );
        const amount = within(dialog).getByLabelText<HTMLInputElement>(
          form.amount,
        );
        const before = amount.value;
        await addBillPhoto(dialog, form.photo);
        await readTheBill(dialog);
        const count = await within(dialog).findByText(/^The AI read \d/);
        const warnings = [...dialog.querySelectorAll(".ui-notice.warn")]
          .map((notice) => notice.textContent)
          .join(" ");
        // The set-up: nothing fills the amount.
        expect(amount.value, `${where}: the amount after the read`).toBe(
          before,
        );
        expect
          .soft(
            warnings,
            `${where}: the amount is not filled and the dialog does not say why`,
          )
          .toContain(says);
        expect
          .soft(warnings, `${where}: the dialog gives the wrong reason`)
          .not.toContain(other);
        expect
          .soft(
            count.textContent,
            `${where}: the total is not used, but it is counted as a field that was read`,
          )
          .toBe("The AI read 5 fields. Check each one against the photo.");
      }
  });

  it("TEST-FE-2465 shows the approver the bill photo, what the AI read and what the person changed", async () => {
    window.location.hash = "#/exreqs/ER270003";
    const billOf = vi.fn<SpendingApi["bill"]["billOf"]>(() =>
      Promise.resolve({
        photos: [{ id: "ph-7", width: 1200, height: 1600 }],
        no_bill_reason: null,
        bill_number: "SH-2210",
        repeat_of: [SEEN],
        repeat_reason: "Second part of one bill",
        ai_read: {
          form: "BRING_BILL",
          result: {
            ...SHOP_READ,
            bill_date: "2027-02-10",
            total_minor: 6_000,
            bill_number: "SH-2210",
          },
        },
      }),
    );
    show("exreqs", fakeApi({ bill: fakeBillApi({ billOf }) }));
    expect(
      await screen.findByText("Bill brought back · EX270004"),
    ).toBeInTheDocument();
    expect(billOf).toHaveBeenCalledWith("prop-1", { expense_id: "x-1" });
    expect(screen.getByRole("img", { name: "Bill photo 1" })).toHaveAttribute(
      "src",
      "/api/v1/properties/prop-1/ledger/bill-photos/ph-7",
    );
    expect(
      screen.getByText("Photo kept with this record. Tap it to compare."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Sent again although it looks like EX270002. Reason: Second part of one bill",
      ),
    ).toBeInTheDocument();
    const lines = screen
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(lines).toEqual(
      expect.arrayContaining([
        "AI read Supplier: AI read",
        "AI read Total: AI said $60.00 · Sok Chenda changed it",
        "AI read Bill date: AI read",
        "AI read Account: AI read",
        "AI read Unit: AI read",
        "AI read Bill number: AI read",
      ]),
    );
  });

  it("TEST-FE-2466 shows No bill with its reason, and Typed by hand when the AI did not read the bill", async () => {
    window.location.hash = "#/exreqs/ER270003";
    const report: RequestDetail = {
      ...DETAIL,
      kind: "URGENT_REPORT",
      spent_on: "2027-02-09",
      expenses: [],
    };
    const empty = {
      photos: [],
      no_bill_reason: null,
      bill_number: null,
      repeat_of: [],
      repeat_reason: null,
      ai_read: null,
    };
    show(
      "exreqs",
      fakeApi({
        request: vi.fn(() => Promise.resolve(report)),
        bill: fakeBillApi({
          billOf: vi.fn(() =>
            Promise.resolve({ ...empty, no_bill_reason: "Street seller" }),
          ),
        }),
      }),
    );
    expect(
      await screen.findByText("No bill: Street seller"),
    ).toBeInTheDocument();
    cleanup();
    show(
      "exreqs",
      fakeApi({
        request: vi.fn(() => Promise.resolve(report)),
        bill: fakeBillApi({
          billOf: vi.fn(() =>
            Promise.resolve({
              ...empty,
              photos: [{ id: "ph-8", width: 1200, height: 1600 }],
            }),
          ),
        }),
      }),
    );
    expect(
      await screen.findByText("Typed by hand, the AI did not read this bill."),
    ).toBeInTheDocument();
  });
});

/* ---------- DL-373: a big expense typed straight in waits for the Owner ---------- */

function hold(extra: Partial<ExpenseHold>): ExpenseHold {
  return {
    id: "h-1",
    expense_date: "2027-02-09",
    account_code: "6010",
    account_name: "Electricity bill (EDC)",
    account_name_km: null,
    description: "EDC bill January",
    amount_cents: 24_000,
    paid_from_code: "1020",
    paid_from_name: "ABA Bank · USD account",
    paid_from_name_km: null,
    supplier_name: "EDC",
    bill_number: "EDC-0127",
    due_date: null,
    unit_number: null,
    created_at: "2027-02-09T09:12:00+07:00",
    created_by: "actor-manager",
    created_by_name: "Chan Sophea",
    status: "WAITING",
    decision_note: null,
    decided_at: null,
    decided_by_name: null,
    expense_number: null,
    photo_ids: ["ph-9"],
    no_bill_reason: null,
    ...extra,
  };
}

const HOLDS: ExpenseHold[] = [
  hold({}),
  hold({
    id: "h-2",
    description: "New TV, lobby",
    bill_number: null,
    supplier_name: "Kim Electric",
    amount_cents: 65_000,
    status: "REFUSED",
    decision_note: "Too dear, ask again",
    decided_at: "2027-02-09T15:00:00+07:00",
    decided_by_name: "Sok Chenda",
  }),
  hold({ id: "h-3", status: "APPROVED", expense_number: "EX270003" }),
];

async function typeExpense(dialog: HTMLElement, amount: string): Promise<void> {
  fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
    target: { value: amount },
  });
  fireEvent.change(within(dialog).getByLabelText(/^Supplier\s?Required$/), {
    target: { value: "Sok Hardware" },
  });
  await addBillPhoto(dialog, "record_expense");
}

describe("Big expenses wait for the Owner (DL-373)", () => {
  it("TEST-FE-2693 above the Expense limit the Accountant's expense says it waits and is sent to the Owner; up to the limit it saves", async () => {
    const api = fakeApi({
      recordExpense: vi.fn(() => Promise.resolve({ id: "h-9", waiting: true })),
    });
    show("expenses", api);
    await press("Record a bill");
    const dialog = await screen.findByRole("dialog");
    await typeExpense(dialog, "100");
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeEnabled();
    expect(dialog).not.toHaveTextContent("This waits for the Owner.");
    fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
      target: { value: "100.01" },
    });
    expect(dialog).toHaveTextContent(
      "Above the Expense limit ($100.00). This waits for the Owner. It goes into the books when the Owner approves.",
    );
    expect(within(dialog).queryByLabelText(/^Your note/)).toBeNull();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send to the Owner" }),
    );
    await waitFor(() => {
      expect(api.recordExpense).toHaveBeenCalledWith(
        "prop-1",
        expect.objectContaining({ amount_cents: 10_001, note: null }),
        A_KEY,
      );
    });
    expect(
      await screen.findByText(
        "Sent to the Owner. Nothing is in the books until the Owner approves.",
      ),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2694 the Owner's own expense above the limit needs a note and posts at once with it", async () => {
    const api = fakeApi();
    show("expenses", api, OWNER);
    await press("Record a bill");
    const dialog = await screen.findByRole("dialog");
    await typeExpense(dialog, "240");
    expect(dialog).not.toHaveTextContent("This waits for the Owner.");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save and post" }),
    );
    expect(
      await within(dialog).findByText(
        "Write a short note. Your own expense above the Expense limit needs one.",
      ),
    ).toBeInTheDocument();
    expect(api.recordExpense).not.toHaveBeenCalled();
    fireEvent.change(
      within(dialog).getByLabelText(/^Your note \(needed above \$100\.00\)/),
      {
        target: { value: " Paid the plumber, checked the work " },
      },
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save and post" }),
    );
    await waitFor(() => {
      expect(api.recordExpense).toHaveBeenCalledWith(
        "prop-1",
        expect.objectContaining({
          amount_cents: 24_000,
          note: "Paid the plumber, checked the work",
        }),
        A_KEY,
      );
    });
    expect(
      await screen.findByText("Expense EX270003 recorded. Entry JE270009."),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2695 the Expenses list shows the waiting and refused big expenses with who and why, and no Decide for the Accountant", async () => {
    const api = fakeApi({
      expenseHolds: vi.fn(() => Promise.resolve(HOLDS)),
      expenses: vi.fn(() =>
        Promise.resolve(
          EXPENSES.map((row, index) =>
            index === 0 ? { ...row, owner_note: "Urgent repair" } : row,
          ),
        ),
      ),
    });
    show("expenses", api);
    const waiting = (await screen.findByText("EDC-0127")).closest("tr");
    if (waiting === null) throw new Error("no row");
    expect(waiting).toHaveTextContent("Waiting for the Owner");
    expect(waiting).toHaveTextContent("Typed by Chan Sophea");
    expect(waiting).toHaveTextContent("$240.00");
    const refused = screen.getByText("New TV, lobby").closest("tr");
    if (refused === null) throw new Error("no row");
    expect(refused).toHaveTextContent("Refused");
    expect(refused).toHaveTextContent("Refused by Sok Chenda");
    expect(refused).toHaveTextContent("Too dear, ask again");
    // An approved one is a posted expense in the list already, not shown twice.
    expect(screen.getAllByText("EDC-0127")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Decide" })).toBeNull();
    expect(await rowOf("EX270004")).toHaveTextContent(
      "Owner's note: Urgent repair",
    );
  });

  it("TEST-FE-2696 the Owner refuses only with a reason, and approves to post it with its entry number", async () => {
    const decideExpenseHold = vi.fn(() => Promise.resolve("x-2"));
    const api = fakeApi({
      expenseHolds: vi.fn(() => Promise.resolve(HOLDS)),
      decideExpenseHold,
    });
    show("expenses", api, OWNER);
    await press("Decide");
    let dialog = await screen.findByRole("dialog", {
      name: "An expense of $240.00 waits for you",
    });
    expect(dialog).toHaveTextContent("Chan Sophea");
    expect(dialog).toHaveTextContent("1 bill photo(s)");
    fireEvent.click(within(dialog).getByRole("button", { name: "Refuse" }));
    expect(
      await within(dialog).findByText("Write the reason to refuse."),
    ).toBeInTheDocument();
    expect(decideExpenseHold).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "Wrong supplier" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Refuse" }));
    expect(
      await screen.findByText("Refused. Nothing went into the books."),
    ).toBeInTheDocument();
    expect(decideExpenseHold).toHaveBeenCalledWith(
      "prop-1",
      "h-1",
      false,
      "Wrong supplier",
      A_KEY,
    );
    await press("Decide");
    dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Approve and post" }),
    );
    expect(
      await screen.findByText(
        "Approved. Expense EX270003 is in the books. Entry JE270009.",
      ),
    ).toBeInTheDocument();
    expect(decideExpenseHold).toHaveBeenLastCalledWith(
      "prop-1",
      "h-1",
      true,
      null,
      A_KEY,
    );
  });
});

/* ---------- UX-45, UX-50: a second read that fails is shown as failed ---------- */

const FORM_FAILED = "Some of this page could not be loaded. Try again.";
const HOLDS_FAILED =
  "The expenses that wait for the Owner could not be loaded. Try again.";
const WITH_RETRY = "failed notice with Retry";

/** The form with 5 report days, so the 3 days a page makes up itself is never the right answer. */
const FORM_5_DAYS: SpendingForm = { ...FORM, report_days: 5 };
const FORM_NO_LIMIT: SpendingForm = {
  ...FORM_5_DAYS,
  expense_limit_cents: null,
};

/** A read that stays open until `fail` is called, and answers `value` when it is read again. */
function failsOnce<T>(value: T) {
  let reject: (reason: Error) => void = () => undefined;
  const read = vi
    .fn<() => Promise<T>>()
    .mockImplementationOnce(
      () =>
        new Promise<T>((_resolve, refuse) => {
          reject = refuse;
        }),
    )
    .mockImplementation(() => Promise.resolve(value));
  const fail = () =>
    act(async () => {
      reject(new LedgerError(500, null));
      await Promise.resolve();
    });
  return { read, fail };
}

function retryOf(words: string): HTMLElement | null {
  const notice = screen
    .queryAllByText(words)[0]
    ?.closest<HTMLElement>(".ui-notice");
  return notice === null || notice === undefined
    ? null
    : within(notice).queryByRole("button", { name: "Try again" });
}

/** What the page says about a second read: failed (with or without Retry), Loading or nothing. */
function noticeOf(words: string): string {
  if (retryOf(words) !== null) return WITH_RETRY;
  if (screen.queryAllByText(words).length > 0) return "failed, no Retry";
  return screen.queryAllByText("Loading…").length > 0 ? "Loading…" : "none";
}

/** Presses Retry when it is there; the checks after it name what is still missing. */
async function retryRead(words: string, answered: RegExp): Promise<void> {
  const retry = retryOf(words);
  if (retry === null) return;
  fireEvent.click(retry);
  await waitFor(() => {
    expect(document.body.textContent).toMatch(answered);
  }).catch(() => undefined);
}

function wrongParts(
  found: Record<string, string>,
  expected: Record<string, string>,
): string[] {
  return Object.entries(expected)
    .filter(([part, right]) => found[part] !== right)
    .map(
      ([part, right]) =>
        `expected ${part} "${right}"; found "${found[part] ?? "not measured"}"`,
    );
}

/** One failure for each state of the page; its message names every part that is wrong. */
function compare(
  where: string,
  found: Record<string, string>,
  expected: Record<string, string>,
): void {
  const wrong = wrongParts(found, expected);
  expect.soft(wrong.length, `${where}: ${wrong.join(" | ")}`).toBe(0);
}

function textOf(words: RegExp): string {
  return screen.queryByText(words)?.textContent.trim() ?? "not shown";
}

/** The text of a row's cell under the column with this heading. */
function cellOf(row: HTMLElement, heading: string): string {
  const heads = [...(row.closest("table")?.querySelectorAll("thead th") ?? [])];
  const index = heads.findIndex((head) => head.textContent === heading);
  return at([...row.querySelectorAll("td")], index).textContent;
}

function cardOf(label: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${label}: `) });
}

describe("A second read that fails (UX-45, UX-50)", () => {
  it("TEST-FE-2793 (UX-45, UX-50) Supplier bills: while the form is read and when its read fails, the page says so with Retry, and the Overdue card, the status and the Overdue list show — and never 0 or Not yet due", async () => {
    const form = failsOnce(FORM_5_DAYS);
    show("bills", fakeApi({ form: form.read }));
    await screen.findByText("SB270001");
    const statusOf = (number: string) => {
      const row = screen.getByText(number).closest("tr");
      if (row === null) throw new Error("no row");
      return cellOf(row, "Status");
    };
    const page = () => ({
      "the notice": noticeOf(FORM_FAILED),
      "the Overdue card": cardOf("Overdue").getAttribute("aria-label") ?? "",
      "the status of the overdue bill": statusOf("SB270001"),
      "the status of the other unpaid bill": statusOf("SB270002"),
    });
    const unread = {
      "the Overdue card": "Overdue: —.",
      "the status of the overdue bill": "—",
      "the status of the other unpaid bill": "—",
    };
    compare("Supplier bills while the form is read", page(), {
      "the notice": "Loading…",
      ...unread,
    });

    await form.fail();
    compare("Supplier bills after the form read failed", page(), {
      "the notice": WITH_RETRY,
      ...unread,
    });

    fireEvent.click(cardOf("Overdue"));
    const overdueList = () => {
      const list = screen.getByRole("region", { name: /^Overdue bills/ });
      const title = within(list).getByRole("heading").textContent;
      const numbers = within(list)
        .queryAllByText(/^SB\d+$/)
        .map((number) => number.textContent);
      const none = within(list).queryByText("No supplier bills here.");
      const rest = list.textContent.slice(title.length);
      return {
        "the title of the Overdue list": title,
        "the Overdue list":
          none?.textContent ??
          (numbers.length > 0
            ? numbers.join(", ")
            : rest.includes("—")
              ? "—"
              : "nothing"),
      };
    };
    compare("Supplier bills after the form read failed", overdueList(), {
      "the title of the Overdue list": "Overdue bills —",
      "the Overdue list": "—",
    });

    await retryRead(FORM_FAILED, /11 days overdue/);
    compare(
      "Supplier bills after Retry",
      {
        "the notice": noticeOf(FORM_FAILED),
        "the Overdue card": cardOf("Overdue").getAttribute("aria-label") ?? "",
        ...overdueList(),
        "the form reads": String(form.read.mock.calls.length),
      },
      {
        "the notice": "none",
        "the Overdue card": "Overdue: $220.00. 1 bill",
        "the title of the Overdue list": "Overdue bills 1",
        "the Overdue list": "SB270001",
        "the form reads": "2",
      },
    );
  });

  it("TEST-FE-2795 (UX-45, UX-50) Expenses: a failed read of the form or of the expenses that wait for the Owner is shown with Retry, never as No expenses yet, and a limit that is not read or that the server does not have is —", async () => {
    const limitNote = (limit: string) =>
      `An Expense request above ${limit} is approved by the Owner; up to ${limit}, by the Accountant (business rule).`;
    const page = () => ({
      "the notice": noticeOf(FORM_FAILED),
      "the limit note": textOf(/^An Expense request above/),
      "the posted expense":
        screen.queryByRole("link", { name: "EX270004" }) === null
          ? "not shown"
          : "shown",
    });

    // 1. The form.
    const form = failsOnce(FORM_5_DAYS);
    show("expenses", fakeApi({ form: form.read }));
    await screen.findByRole("link", { name: "EX270004" });
    const unread = {
      "the limit note": limitNote("—"),
      "the posted expense": "shown",
    };
    compare("Expenses while the form is read", page(), {
      "the notice": "Loading…",
      ...unread,
    });
    await form.fail();
    compare("Expenses after the form read failed", page(), {
      "the notice": WITH_RETRY,
      ...unread,
    });
    await retryRead(FORM_FAILED, /request above \$100\.00/);
    compare("Expenses after Retry of the form", page(), {
      "the notice": "none",
      "the limit note": limitNote("$100.00"),
      "the posted expense": "shown",
    });
    cleanup();

    // 2. The expenses that wait for the Owner, with and without posted expenses beside them.
    for (const posted of [[], EXPENSES]) {
      const beside = `with ${String(posted.length)} posted expenses`;
      const holds = failsOnce(HOLDS);
      show(
        "expenses",
        fakeApi({
          expenses: vi.fn(() => Promise.resolve(posted)),
          expenseHolds: holds.read,
        }),
      );
      await screen.findByText(/^An Expense request above \$100\.00/);
      const card = () => ({
        "the notice": noticeOf(HOLDS_FAILED),
        "the empty text": textOf(/^No expenses yet\.$/),
        "the waiting expense": textOf(/^EDC-0127$/),
      });
      const missing = {
        "the empty text": "not shown",
        "the waiting expense": "not shown",
      };
      compare(
        `Expenses ${beside}, while the waiting expenses are read`,
        card(),
        { "the notice": "Loading…", ...missing },
      );
      await holds.fail();
      compare(
        `Expenses ${beside}, after the read of the waiting expenses failed`,
        card(),
        { "the notice": WITH_RETRY, ...missing },
      );
      await retryRead(HOLDS_FAILED, /EDC-0127/);
      compare(
        `Expenses ${beside}, after Retry of the waiting expenses`,
        card(),
        {
          "the notice": "none",
          "the empty text": "not shown",
          "the waiting expense": "EDC-0127",
        },
      );
      cleanup();
    }

    // 3. The server answers and has no limit: nothing failed, and the amount is still not a blank.
    show(
      "expenses",
      fakeApi({ form: vi.fn(() => Promise.resolve(FORM_NO_LIMIT)) }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Record a bill" }),
      ).toBeEnabled();
    });
    compare("Expenses when the server has no limit", page(), {
      "the notice": "none",
      "the limit note": limitNote("—"),
      "the posted expense": "shown",
    });
  });

  it("TEST-FE-2797 (UX-45, UX-50) Expense requests: when the form read fails, the page says so with Retry, the next step, the count for you, the limit and the days are —, and only a real answer with no limit means the Owner approves", async () => {
    const nextStep = async (number: string) =>
      cellOf(await rowOf(number), "Your next step");
    const page = async () => ({
      "the notice": noticeOf(FORM_FAILED),
      "the next step of the $60.00 request": await nextStep("ER270001"),
      "the next step of the $520.00 request": await nextStep("ER270002"),
      "the Pending approval card":
        cardOf("Pending approval").getAttribute("aria-label") ?? "",
      "the Late reports card":
        cardOf("Late reports").getAttribute("aria-label") ?? "",
      "what you may do": textOf(/^You approve requests up to/),
      "the note under the list": textOf(/^An Expense request above/),
    });
    const words = (limit: string, days: string) => ({
      "the Late reports card": `Late reports: 1. Receipt overdue after ${days} days`,
      "what you may do": `You approve requests up to ${limit}. Above that, the Owner approves. You give advances, record bills and reimburse staff.`,
      "the note under the list": `An Expense request above ${limit} is approved by the Owner; up to ${limit}, by the Accountant (business rule). Send the Expense report with the bill within ${days} days of spending (business rule).`,
    });
    const unread = {
      "the next step of the $60.00 request": "—",
      "the next step of the $520.00 request": "—",
      "the Pending approval card": "Pending approval: 3. $640.00 · — for you",
      ...words("—", "—"),
    };

    const form = failsOnce(FORM_5_DAYS);
    show("exreqs", fakeApi({ form: form.read }));
    await rowOf("ER270001");
    compare("Expense requests while the form is read", await page(), {
      "the notice": "Loading…",
      ...unread,
    });
    await form.fail();
    compare("Expense requests after the form read failed", await page(), {
      "the notice": WITH_RETRY,
      ...unread,
    });
    await retryRead(FORM_FAILED, /1 for you/);
    compare("Expense requests after Retry", await page(), {
      "the notice": "none",
      "the next step of the $60.00 request": "Approve",
      "the next step of the $520.00 request": "Pending Owner approval",
      "the Pending approval card": "Pending approval: 3. $640.00 · 1 for you",
      ...words("$100.00", "5"),
    });
    cleanup();

    // The server answers and has no limit: only the Owner approves, and the amounts are —.
    show(
      "exreqs",
      fakeApi({ form: vi.fn(() => Promise.resolve(FORM_NO_LIMIT)) }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "New Expense request" }),
      ).toBeEnabled();
    });
    compare("Expense requests when the server has no limit", await page(), {
      "the notice": "none",
      "the next step of the $60.00 request": "Pending Owner approval",
      "the next step of the $520.00 request": "Pending Owner approval",
      "the Pending approval card": "Pending approval: 3. $640.00",
      ...words("—", "5"),
    });
  });

  it("TEST-FE-2799 (UX-45, UX-50) One Expense request: when the form read fails, the page says so with Retry, Who approves is —, no waiting line names the Owner, and no day count is made up", async () => {
    window.location.hash = "#/exreqs/ER270003";

    // 1. A late report of $60.00 that waits for approval.
    const report: RequestDetail = {
      ...DETAIL,
      kind: "URGENT_REPORT",
      status: "WAITING",
      spent_on: "2027-02-01",
      is_late: true,
      steps: DETAIL.steps.slice(0, 1),
      advance: null,
      expenses: [],
    };
    const page = () => ({
      "the notice": noticeOf(FORM_FAILED),
      "Who approves":
        screen.getByText("Who approves").nextElementSibling?.textContent ?? "",
      "the waiting line": textOf(/^Waits for /),
      "the Late mark":
        screen.queryAllByText("Late").length > 0 ? "shown" : "not shown",
      // The Late mark stands in the same line, before the sentence.
      "the sentence of the late report": textOf(
        /^This report is late\./,
      ).replace(/^Late /, ""),
      "the Approve button":
        screen.queryByRole("button", { name: "Approve" }) === null
          ? "not shown"
          : "shown",
    });
    const unread = {
      "Who approves": "—",
      "the waiting line": "not shown",
      "the Late mark": "shown",
      "the sentence of the late report": "not shown",
      "the Approve button": "not shown",
    };
    const form = failsOnce(FORM_5_DAYS);
    show(
      "exreqs",
      fakeApi({
        form: form.read,
        request: vi.fn(() => Promise.resolve(report)),
      }),
    );
    await screen.findByText("Who approves");
    compare("One request while the form is read", page(), {
      "the notice": "Loading…",
      ...unread,
    });
    await form.fail();
    compare("One request after the form read failed", page(), {
      "the notice": WITH_RETRY,
      ...unread,
    });
    await retryRead(FORM_FAILED, /up to \$100\.00/);
    compare("One request after Retry", page(), {
      "the notice": "none",
      "Who approves":
        "Approved by: the Accountant (up to $100.00) or the Owner.",
      "the waiting line": "not shown",
      "the Late mark": "shown",
      "the sentence of the late report":
        "This report is late. It was due on 06/02/2027 (5 days after spending, business rule).",
      "the Approve button": "shown",
    });
    cleanup();

    // 2. An advance that is given: the days the staff member has to bring the bill.
    const daysToBring = () => ({
      "the days to bring the bill":
        /within (\d+ days)/.exec(textOf(/^The staff member brings/))?.[1] ??
        "no number",
    });
    const second = failsOnce(FORM_5_DAYS);
    show(
      "exreqs",
      fakeApi({
        form: second.read,
        request: vi.fn(() =>
          Promise.resolve({ ...DETAIL, status: "PAID_OUT" as const }),
        ),
      }),
    );
    await screen.findByText("Who approves");
    await second.fail();
    compare("One paid-out request after the form read failed", daysToBring(), {
      "the days to bring the bill": "no number",
    });
    await retryRead(FORM_FAILED, /within 5 days/);
    compare("One paid-out request after Retry", daysToBring(), {
      "the days to bring the bill": "5 days",
    });
  });
});

/* ---------- UX-45, UX-50: a save that worked, and the read after it that failed ---------- */

const LIST_FAILED = "This list could not be loaded. Try again.";
const NOT_SAVED = "This was not saved. Try again.";
const UNREAD =
  "This was saved, but its number could not be loaded. Do not send it again.";
const UNREAD_KM =
  "បានរក្សាទុកហើយ ប៉ុន្តែមិនអាចអានលេខរបស់វាបានទេ។ សូមកុំផ្ញើម្តងទៀត។";

/**
 * A save command and the reads of the same page. `save` may be refused; `read` names which read
 * after the save fails (1 is the read for the number). Reads before the save always work.
 */
function roundTrip(fails: { save?: Error; read?: [number, Error] }) {
  const seen = { saves: 0, readsAfter: 0 };
  return {
    seen,
    save:
      <T,>(value: T) =>
      (): Promise<T> => {
        seen.saves += 1;
        return fails.save === undefined
          ? Promise.resolve(value)
          : Promise.reject(fails.save);
      },
    read:
      <T,>(value: T) =>
      (): Promise<T> => {
        if (seen.saves === 0) return Promise.resolve(value);
        seen.readsAfter += 1;
        return fails.read?.[0] === seen.readsAfter
          ? Promise.reject(fails.read[1])
          : Promise.resolve(value);
      },
  };
}
type RoundTrip = ReturnType<typeof roundTrip>;

interface LedgerSave {
  /** The page and the command, for the failure message. */
  name: string;
  tab: SpendingTab;
  language?: "en" | "km";
  api: (trip: RoundTrip) => Partial<SpendingApi>;
  /** Opens the dialog and fills it, so that it can be sent. */
  open: () => Promise<HTMLElement>;
  /** The button that sends it. */
  send: string;
  /** The saved message when the number is not known. */
  saved: string;
}

async function openFromHeader(button: string): Promise<HTMLElement> {
  await press(button);
  return screen.findByRole("dialog");
}

async function openFromRow(text: string, button: string): Promise<HTMLElement> {
  const row = (await screen.findByText(text)).closest("tr");
  if (row === null) throw new Error("no row");
  const open = within(row).getByRole("button", { name: button });
  await waitFor(() => {
    expect(open).toBeEnabled();
  });
  fireEvent.click(open);
  return screen.findByRole("dialog");
}

/** The buttons of a dialog, in screen order, as "filled: <text>", "red: <text>" or "plain: <text>". */
function dialogRow(dialog: HTMLElement): string[] {
  const row = dialog.querySelector(".ui-dlg-buttons");
  if (row === null) throw new Error("no .ui-dlg-buttons row in the dialog");
  return [...row.children].map((element) => {
    const kind = element.classList.contains("primary")
      ? "filled"
      : element.classList.contains("danger")
        ? "red"
        : "plain";
    return `${kind}: ${element.textContent.trim()}`;
  });
}

function typeReason(dialog: HTMLElement): void {
  fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
    target: { value: "Recorded twice" },
  });
}

const PAY: LedgerSave = {
  name: "Supplier bills, Pay",
  tab: "bills",
  api: (trip) => ({ payBill: trip.save("p-1"), bills: trip.read(BILLS) }),
  open: () => openFromRow("SB270002", "Pay"),
  send: "Pay",
  saved: "Bill SB270002 paid. Entry —.",
};

const BILL_SAVES: LedgerSave[] = [
  {
    name: "Supplier bills, Add supplier bill",
    tab: "bills",
    api: (trip) => ({
      recordExpense: trip.save({ id: "x-2", waiting: false }),
      expenses: trip.read(EXPENSES),
    }),
    open: async () => {
      const dialog = await openFromHeader("Add supplier bill");
      fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
        target: { value: "50" },
      });
      fireEvent.change(within(dialog).getByLabelText(/^Supplier\s?Required$/), {
        target: { value: "Sok Hardware" },
      });
      await addBillPhoto(dialog, "supplier_bill");
      return dialog;
    },
    send: "Save",
    saved: "Supplier bill — added. Entry —.",
  },
  PAY,
  {
    name: "Supplier bills, Reverse payment",
    tab: "bills",
    api: (trip) => ({
      reverseBillPayment: trip.save("p-1"),
      bills: trip.read(BILLS),
    }),
    open: async () => {
      const dialog = await openFromRow("SB270002", "Reverse payment");
      typeReason(dialog);
      return dialog;
    },
    send: "Reverse payment",
    saved: "Payment on SB270002 reversed. Entry —.",
  },
];

const NEW_EXPENSE: LedgerSave = {
  name: "Expenses, Record a bill",
  tab: "expenses",
  api: (trip) => ({
    recordExpense: trip.save({ id: "x-2", waiting: false }),
    expenses: trip.read(EXPENSES),
  }),
  open: async () => {
    const dialog = await openFromHeader("Record a bill");
    await typeExpense(dialog, "50");
    return dialog;
  },
  send: "Save",
  saved: "Expense — recorded. Entry —.",
};

const EXPENSE_SAVES: LedgerSave[] = [
  NEW_EXPENSE,
  {
    name: "Expenses, Void",
    tab: "expenses",
    api: (trip) => ({
      voidExpense: trip.save("x-1"),
      expenses: trip.read(EXPENSES),
    }),
    open: async () => {
      const dialog = await openFromRow("EX270004", "Void");
      typeReason(dialog);
      return dialog;
    },
    send: "Void",
    saved: "EX270004 voided. Reversing entry —.",
  },
  {
    name: "Expenses, Approve and post",
    tab: "expenses",
    api: (trip) => ({
      decideExpenseHold: trip.save("x-2"),
      expenses: trip.read(EXPENSES),
      expenseHolds: () => Promise.resolve(HOLDS),
    }),
    open: () => openFromRow("EDC-0127", "Decide"),
    send: "Approve and post",
    saved: "Approved. Expense — is in the books. Entry —.",
  },
];

const REIMBURSE: LedgerSave = {
  name: "Expense requests, Reimburse staff",
  tab: "exreqs",
  api: (trip) => ({
    payBack: trip.save("pb-1"),
    request: trip.read(DETAIL),
    requests: trip.read(REQUESTS),
  }),
  open: () => openFromRow("ER270004", "Reimburse staff"),
  send: "Reimburse staff",
  saved: "Reimbursed. Entry —.",
};

const REQUEST_SAVES: LedgerSave[] = [
  {
    name: "Expense requests, New Expense request",
    tab: "exreqs",
    api: (trip) => ({
      submitRequest: trip.save("r-1"),
      requests: trip.read(REQUESTS),
    }),
    open: async () => {
      const dialog = await openFromHeader("New Expense request");
      typeReport(dialog);
      return dialog;
    },
    send: "Send",
    saved: "Expense request submitted for approval.",
  },
  {
    name: "Expense requests, New Expense report",
    tab: "exreqs",
    api: (trip) => ({
      submitRequest: trip.save("r-1"),
      requests: trip.read(REQUESTS),
    }),
    open: async () => {
      const dialog = await openFromHeader("New Expense report");
      typeReport(dialog);
      await addBillPhoto(dialog, "urgent_report");
      return dialog;
    },
    send: "Send",
    saved: "Expense report submitted for approval.",
  },
  {
    name: "Expense requests, Give advance",
    tab: "exreqs",
    api: (trip) => ({
      giveAdvance: trip.save("r-7"),
      request: trip.read(DETAIL),
      requests: trip.read([
        req({ id: "r-7", request_number: "ER270007", status: "APPROVED" }),
      ]),
    }),
    open: () => openFromRow("ER270007", "Give advance"),
    send: "Give advance",
    saved: "Advance given. Entry —.",
  },
  {
    name: "Expense requests, Record bill",
    tab: "exreqs",
    api: (trip) => ({
      recordBill: trip.save("x-1"),
      request: trip.read(DETAIL),
      requests: trip.read(REQUESTS),
    }),
    open: async () => {
      const dialog = await openFromRow("ER270003", "Record bill");
      await addBillPhoto(dialog, "bring_bill");
      return dialog;
    },
    send: "Record bill",
    saved: "Bill recorded as expense —. Entry —.",
  },
  REIMBURSE,
];

/** Sends the command on a new page, and waits until its dialog closes or says what is wrong. */
async function sendSave(save: LedgerSave, trip: RoundTrip): Promise<void> {
  cleanup();
  window.location.hash = "";
  show(save.tab, fakeApi(save.api(trip)), OWNER, save.language);
  const dialog = await save.open();
  fireEvent.click(within(dialog).getByRole("button", { name: save.send }));
  await waitFor(() => {
    expect(
      dialogState(),
      `${save.name}: the dialog neither closed nor said what is wrong`,
    ).not.toBe("open");
  });
}

/** "closed", "open", or "open: " and what the dialog says is wrong. */
function dialogState(): string {
  const dialog = screen.queryByRole("dialog");
  if (dialog === null) return "closed";
  const alert = within(dialog).queryByRole("alert");
  return alert === null ? "open" : `open: ${alert.textContent}`;
}

function afterSave(trip: RoundTrip) {
  return {
    "the saved message":
      document.querySelector(".ui-notice.ok")?.textContent.trim() ??
      "not shown",
    "the dialog": dialogState(),
    "the times it was sent": String(trip.seen.saves),
    "the page": window.location.hash === "" ? "the list" : window.location.hash,
  };
}

/** The save works and the read for its number fails. */
async function checkUnread(
  save: LedgerSave,
  status = 503,
  unread = UNREAD,
): Promise<void> {
  const trip = roundTrip({ read: [1, new LedgerError(status, null)] });
  await sendSave(save, trip);
  compare(
    `${save.name}, the read after the save failed (${String(status)})`,
    afterSave(trip),
    {
      "the saved message": `${save.saved} ${unread}`,
      "the dialog": "closed",
      "the times it was sent": "1",
      "the page": "the list",
    },
  );
}

describe("A save that worked, and the read after it that failed (UX-45, UX-50)", () => {
  it("TEST-FE-2805 (UX-45, UX-50) Supplier bills: when a new bill, a payment or a reversal is saved and the read after it fails, the dialog closes and the page says it was saved, with — for the number", async () => {
    for (const save of BILL_SAVES) await checkUnread(save);
    await checkUnread(PAY, 403);
    await checkUnread(
      {
        ...PAY,
        name: "Supplier bills in Khmer, Pay",
        language: "km",
        open: () => openFromRow("SB270002", "បង់"),
        send: "បង់",
        saved: "បានបង់វិក្កយបត្រ SB270002។ ធាតុ —។",
      },
      503,
      UNREAD_KM,
    );
  });

  it("TEST-FE-2807 (UX-45, UX-50) Expenses: when a new expense, a void or an approval is saved and the read after it fails, the dialog closes and the page says it was saved, with — for the number", async () => {
    for (const save of EXPENSE_SAVES) await checkUnread(save);

    // The read works and does not hold the new expense: the number is —, and nothing failed.
    const trip = roundTrip({});
    await sendSave(
      {
        ...NEW_EXPENSE,
        api: () => ({
          recordExpense: trip.save({ id: "x-new", waiting: false }),
          expenses: trip.read(EXPENSES),
        }),
      },
      trip,
    );
    compare(
      `${NEW_EXPENSE.name}, the read after the save does not hold it`,
      afterSave(trip),
      {
        "the saved message": NEW_EXPENSE.saved,
        "the dialog": "closed",
        "the times it was sent": "1",
        "the page": "the list",
      },
    );
  });

  it("TEST-FE-2809 (UX-45, UX-50) Expense requests: when a request, a report, an advance, a bill or a reimbursement is saved and the read after it fails, the dialog closes and the list says it was saved, with — for the number", async () => {
    for (const save of REQUEST_SAVES) await checkUnread(save);
  });

  it("TEST-FE-2811 (UX-45) Supplier bills and Expense requests: when the list cannot be read again after a save, the saved message and the failed notice with Retry both show, and the message stays after Retry", async () => {
    const cases: [LedgerSave, string, RegExp][] = [
      [PAY, "Bill SB270002 paid. Entry JE270006.", /SB270001/],
      [REIMBURSE, "Reimbursed. Entry JE270012.", /ER270001/],
    ];
    const paidBack: RequestDetail = {
      ...DETAIL,
      paybacks: [
        {
          paid_on: "2027-02-10",
          amount_cents: 2_500,
          from_code: "1010",
          entry_number: "JE270012",
          by_name: "Sok Chenda",
        },
      ],
    };
    for (const [save, saved, inList] of cases) {
      // The first read after the save finds the number; the second is the list.
      const trip = roundTrip({ read: [2, new LedgerError(503, null)] });
      const api = save.api(trip);
      if (api.request !== undefined) api.request = trip.read(paidBack);
      await sendSave({ ...save, api: () => api }, trip);
      await screen.findByText(LIST_FAILED);
      const page = () => ({
        "the saved message": afterSave(trip)["the saved message"],
        "the notice": noticeOf(LIST_FAILED),
      });
      compare(
        `${save.name}, the list could not be read again after the save`,
        page(),
        { "the saved message": saved, "the notice": WITH_RETRY },
      );
      await retryRead(LIST_FAILED, inList);
      compare(`${save.name}, after Retry of the list`, page(), {
        "the saved message": saved,
        "the notice": "none",
      });
    }
  });

  it("TEST-FE-2813 (UX-45) Ledger saves: when the server refuses the save with a reason, each of the eleven dialogs stays open and shows the reason, and the page reads nothing after it", async () => {
    const saves = [...BILL_SAVES, ...EXPENSE_SAVES, ...REQUEST_SAVES];
    expect(saves).toHaveLength(11);
    for (const save of saves) {
      const trip = roundTrip({
        save: new LedgerError(422, "This month is closed"),
      });
      await sendSave(save, trip);
      compare(
        `${save.name}, the server refused the save (422)`,
        {
          ...afterSave(trip),
          "the reads after the save": String(trip.seen.readsAfter),
        },
        {
          "the saved message": "not shown",
          "the dialog":
            "open: This could not be completed: This month is closed",
          "the times it was sent": "1",
          "the page": "the list",
          "the reads after the save": "0",
        },
      );
    }
  });
});

/* ---------- UX-45: a save whose result is not known ---------- */

const NOT_KNOWN =
  "The app did not get a clear answer, so it is not known if this was saved. Reload the page and check before you try again.";
const NOT_KNOWN_KM =
  "កម្មវិធីមិនបានទទួលចម្លើយច្បាស់លាស់ទេ ដូច្នេះមិនដឹងថាបានរក្សាទុកឬអត់។ សូមផ្ទុកទំព័រឡើងវិញ ហើយពិនិត្យមើលមុនពេលអ្នកព្យាយាមម្តងទៀត។";

/** No clear answer: Save stays on, and the same button sends the same key again (DL-397). */
const SAME_BUTTON =
  "The app did not get a clear answer, so it is not known if this was saved. Press the same button again: it is saved only once. Or press Cancel and check the page.";
/** An earlier try was saved, and this press sent something else: Save goes off (DL-397). */
const EARLIER_SAVED =
  "An earlier try was saved. This last try did not change it. Press Cancel and check the page.";
/**
 * The same two sentences in Khmer, as the owner set them on 17/12/2026: the number of characters and
 * the sha256, so a wrong copy cannot pass. When one fails, correct the sentence, never the number.
 */
const SAME_BUTTON_KM =
  "156 bdfcd183b56461db433e0683806221f692438350da6b3b653e9677881ab7360c";
const EARLIER_SAVED_KM =
  "105 684222380fceefb4bf72c5c59acf0526e2877fcef1012cb45e229d47d1fa45a5";

/** The number of characters (Unicode code points) of a text and its sha256 (UTF-8). */
function twoNumbers(text: string): string {
  const sha256 = createHash("sha256").update(text, "utf8").digest("hex");
  return `${String(Array.from(text).length)} ${sha256}`;
}

/** What the open dialog says is wrong. */
function alertText(): string {
  const dialog = screen.queryByRole("dialog");
  const alert = dialog === null ? null : within(dialog).queryByRole("alert");
  return alert?.textContent ?? "not shown";
}

const PAY_KM: LedgerSave = {
  ...PAY,
  name: "Supplier bills in Khmer, Pay",
  language: "km",
  open: () => openFromRow("SB270002", "បង់"),
  send: "បង់",
};

/** The saves that read nothing after them, so the tests above do not hold them. */
const SAVES_WITHOUT_READ: LedgerSave[] = [
  {
    name: "Expenses, Refuse",
    tab: "expenses",
    api: (trip) => ({
      decideExpenseHold: trip.save("h-1"),
      expenseHolds: () => Promise.resolve(HOLDS),
    }),
    open: async () => {
      const dialog = await openFromRow("EDC-0127", "Decide");
      typeReason(dialog);
      return dialog;
    },
    send: "Refuse",
    saved: "Refused. Nothing went into the books.",
  },
  {
    name: "Expense requests, Approve",
    tab: "exreqs",
    api: (trip) => ({ decide: trip.save("r-1") }),
    open: () => openFromRow("ER270001", "Approve"),
    send: "Approve",
    saved: "ER270001 approved.",
  },
  {
    name: "Expense requests, Void",
    tab: "exreqs",
    api: (trip) => ({
      voidRequest: trip.save("r-1"),
      request: () => Promise.resolve({ ...DETAIL, ...req({}) }),
    }),
    open: async () => {
      window.location.hash = "#/exreqs/ER270001";
      const dialog = await openFromHeader("Void");
      typeReason(dialog);
      return dialog;
    },
    send: "Void",
    saved: "ER270001 is void.",
  },
];

/** What the made-up network does with one call of the real client. */
type Answer = () => Promise<Response>;

const lost: Answer = () => Promise.reject(new TypeError("Failed to fetch"));

function answers(status: number, body: object | string): Answer {
  return () =>
    Promise.resolve(
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
      }),
    );
}

function refuses(status: number, message: string, code = "REFUSED"): Answer {
  return answers(status, { error: { code, message } });
}

/** Answers each call by a part of its path, and keeps the paths that were sent. */
function network(routes: Record<string, Answer>): string[] {
  const sent: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) => {
      sent.push(path);
      const route = Object.entries(routes).find(([part]) =>
        path.includes(part),
      );
      if (route === undefined) throw new Error(`no answer for ${path}`);
      return route[1]();
    }),
  );
  return sent;
}

function signInToken(cookie: string): void {
  vi.spyOn(document, "cookie", "get").mockReturnValue(cookie);
}

/** The Expense requests, and one more that is approved and waits for its advance. */
const LISTED: ExpenseRequest[] = [
  ...REQUESTS,
  req({ id: "r-7", request_number: "ER270007", status: "APPROVED" }),
];

/** The page of the request with this number, in the same status as its row of the list. */
function detailOf(number: string): RequestDetail {
  const row = LISTED.find((item) => item.request_number === number);
  if (row === undefined) throw new Error(`no request ${number}`);
  return { ...DETAIL, ...row };
}

const OLD_WORDS = "Bathroom tap leaking";
const NEW_WORDS = "Bathroom tap, read again";

/**
 * The reads of one page. They answer at once until `closing` is called. From then on they are
 * counted, and they stay open until `answer` is called; the list then holds one new row, and an
 * Expense request has new words.
 */
function readsAfterClose() {
  const seen = {
    bills: 0,
    expenses: 0,
    expenseHolds: 0,
    form: 0,
    requests: 0,
    request: 0,
  };
  let counted = false;
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  const read =
    <T,>(part: keyof typeof seen, before: T, after: T) =>
    (): Promise<T> => {
      if (!counted) return Promise.resolve(before);
      seen[part] += 1;
      return opened.then(() => after);
    };
  const newBill = { ...at(BILLS, 0), id: "b-9", bill_number: "SB270009" };
  const newExpense = {
    ...at(EXPENSES, 0),
    id: "x-9",
    expense_number: "EX270009",
  };
  const newRequest = req({ id: "r-9", request_number: "ER270009" });
  const api: Partial<SpendingApi> = {
    bills: read("bills", BILLS, [newBill, ...BILLS]),
    expenses: read("expenses", EXPENSES, [newExpense, ...EXPENSES]),
    expenseHolds: read("expenseHolds", HOLDS, HOLDS),
    form: read("form", FORM, FORM),
    requests: read("requests", LISTED, [newRequest, ...LISTED]),
    request: (_property, number) =>
      read("request", detailOf(number), {
        ...detailOf(number),
        description: NEW_WORDS,
        reason: NEW_WORDS,
      })(),
  };
  return {
    seen,
    api,
    closing: () => {
      counted = true;
    },
    answer: () =>
      act(async () => {
        open();
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      }),
  };
}

/** Lets every promise that can settle now do so, and draws the page again. */
function settled(): Promise<void> {
  return act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

type PageRead = "bills" | "expenses" | "form" | "requests" | "request";

/**
 * The reads of one page. They answer at once; those started after `hold` stay open until
 * `settle`, and the reads after that answer at once again.
 */
function heldReads() {
  let held: PageRead | null = null;
  let waiting: { answer: () => void; fail: () => void }[] = [];
  const read =
    <T,>(part: PageRead, value: T) =>
    (): Promise<T> =>
      held === part
        ? new Promise<T>((resolve, reject) => {
            waiting.push({
              answer: () => {
                resolve(value);
              },
              fail: () => {
                reject(new LedgerError(503, null));
              },
            });
          })
        : Promise.resolve(value);
  const api: Partial<SpendingApi> = {
    bills: read("bills", BILLS),
    expenses: read("expenses", EXPENSES),
    form: read("form", FORM),
    requests: read("requests", LISTED),
    request: (_property, number) => read("request", detailOf(number))(),
  };
  return {
    api,
    hold: (part: PageRead) => {
      held = part;
    },
    /** How many reads are open now. */
    open: () => waiting.length,
    settle: async (how: "answer" | "fail") => {
      if (waiting.length === 0) throw new Error("no read of the page is open");
      held = null;
      for (const one of waiting) one[how]();
      waiting = [];
      await settled();
    },
  };
}

/** A save that stays open until `settle`: with an error it fails, without one it is saved. */
function heldSave() {
  const trip = roundTrip({});
  let finish: (error: LedgerError | null) => void = () => {
    throw new Error("nothing was sent");
  };
  const held: RoundTrip = {
    ...trip,
    save:
      <T,>(value: T) =>
      (): Promise<T> => {
        trip.seen.saves += 1;
        return new Promise<T>((resolve, reject) => {
          finish = (error) => {
            if (error === null) resolve(value);
            else reject(error);
          };
        });
      },
  };
  return {
    trip: held,
    settle: async (error: LedgerError | null) => {
      finish(error);
      await settled();
    },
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

/** Presses the button when it is there; the checks after it name what is wrong. */
async function pressIfThere(name: string, inDialog = false): Promise<void> {
  if (buttonState(name, inDialog) === "not there") return;
  const place = inDialog ? screen.getByRole("dialog") : document.body;
  fireEvent.click(within(place).getByRole("button", { name }));
  await settled();
}

/** A browser moves the focus to the button that is pressed; `fireEvent.click` does not. */
function focusPressed(event: Event): void {
  if (event.target instanceof Element) event.target.closest("button")?.focus();
}

function focusPlace(): string {
  const place = document.activeElement;
  if (place === null || place === document.body) return "nowhere";
  const name = place.getAttribute("aria-label") ?? place.textContent.trim();
  if (place.tagName === "SECTION") return `the list region ${name}`;
  return `the ${name} ${place.tagName.toLowerCase()}`;
}

/**
 * What is wrong in each state of the page, and one failure for each part of a test. States with the
 * same faults share one line.
 */
function faultList() {
  let states: { where: string; wrong: string[] }[] = [];
  return {
    /** Starts a state of the page. The function it returns compares one part of it. */
    state: (where: string) => {
      const wrong: string[] = [];
      states.push({ where, wrong });
      return (part: string, found: string, right: string) => {
        wrong.push(...wrongParts({ [part]: found }, { [part]: right }));
      };
    },
    report: (part: string) => {
      const faults = new Map<string, string[]>();
      for (const { where, wrong } of states) {
        if (wrong.length === 0) continue;
        const text = wrong.join(" | ");
        faults.set(text, [...(faults.get(text) ?? []), where]);
      }
      const lines = [...faults].map(
        ([text, places]) => `${places.join("; ")}: ${text}`,
      );
      expect.soft(lines.length, `${part}:\n${lines.join("\n")}\n`).toBe(0);
      states = [];
    },
  };
}

/**
 * Opens the page, leaves it and opens it again: it shows what it has read while it reads it again,
 * and a dialog can be opened and sent meanwhile. `between` runs while the page is left.
 */
async function openAgain(
  tab: SpendingTab,
  api: SpendingApi,
  between: () => void,
): Promise<void> {
  const page = (active: boolean) => (
    <SpendingPage
      active={active}
      actorId={ME}
      api={api}
      capabilities={OWNER}
      language="en"
      propertyId="prop-1"
      tab={tab}
    />
  );
  const { rerender } = render(page(true));
  await settled();
  rerender(page(false));
  between();
  rerender(page(true));
}

/** Presses the send button of the open dialog, without waiting for an answer. */
function pressSend(save: LedgerSave): void {
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: save.send }));
}

/** Waits until the dialog closes or says what is wrong. */
async function dialogAnswered(save: LedgerSave): Promise<void> {
  await waitFor(() => {
    expect(
      dialogState(),
      `${save.name}: the dialog neither closed nor said what is wrong`,
    ).not.toBe("open");
  });
}

/** The address of the list of Expense requests, or of one request. */
function requestAddress(number: string | null): string {
  return number === null ? "" : `#/exreqs/${number}`;
}

/** Goes to the list of Expense requests or to one request, as Back or a link does. */
function goToRequests(number: string | null): void {
  act(() => {
    openPageInAddress("exreqs", false, number ?? undefined);
  });
}

function shownText(there: boolean): string {
  return there ? "shown" : "not shown";
}

/** On a phone an open form dialog is the current step of the browser history. */
function onDialogStep(): boolean {
  const step: unknown = window.history.state;
  return typeof step === "object" && step !== null && "v81Drawer" in step;
}

/** The phone's Back: the real history of the test browser, until the page has heard it. */
async function pressPhoneBack(): Promise<void> {
  await act(async () => {
    const heard = new Promise<void>((resolve) => {
      window.addEventListener(
        "popstate",
        () => {
          resolve();
        },
        { once: true },
      );
    });
    window.history.back();
    await heard;
  });
  await settled();
}

/** Takes the page away, and waits until the history step of its dialog is gone too. */
async function leavePhonePage(): Promise<void> {
  cleanup();
  await waitFor(() => {
    expect(onDialogStep()).toBe(false);
  });
}

describe("The focus after an expense is voided or decided (UX-42)", () => {
  afterEach(() => {
    document.removeEventListener("click", focusPressed, true);
  });

  it("TEST-FE-2825 (UX-42) Expenses: after a void, an approval or a refusal that goes through, the focus goes back to the button that opened the dialog, or to the list when a read that failed took that button away", async () => {
    document.addEventListener("click", focusPressed, true);
    const { state, report } = faultList();
    const saves = [...EXPENSE_SAVES, ...SAVES_WITHOUT_READ].filter(
      (save) => save.tab === "expenses" && save !== NEW_EXPENSE,
    );
    expect(saves).toHaveLength(3);
    for (const save of saves)
      for (const readFails of [true, false]) {
        const measure = state(
          `${save.name}, ${readFails ? "a read of the list fails while the save is running" : "no read fails"}`,
        );
        const opener = save.send === "Void" ? "Void" : "Decide";
        const reads = heldReads();
        const sent = heldSave();
        cleanup();
        await openAgain(
          save.tab,
          fakeApi({ ...save.api(sent.trip), ...reads.api }),
          () => {
            if (readFails) reads.hold("expenses");
          },
        );
        await save.open();
        pressSend(save);
        await settled();
        if (readFails) {
          await reads.settle("fail");
          // The row goes, and the button that opened the dialog goes with it.
          measure(
            "the rows after the failed read",
            shownText(document.querySelector("tbody tr") !== null),
            "not shown",
          );
        }
        await sent.settle(null);
        measure("the dialog after the save", dialogState(), "closed");
        measure(
          "the saved message",
          shownText(document.querySelector(".ui-notice.ok") !== null),
          "shown",
        );
        measure(
          "the focus after the save",
          focusPlace(),
          readFails ? "the list region Expenses" : `the ${opener} button`,
        );
      }
    report("Expenses, the focus after a save that goes through");
  });
});

describe("A save whose result is not known (UX-45)", () => {
  afterEach(() => {
    document.removeEventListener("click", focusPressed, true);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("TEST-FE-2817 (UX-45) Ledger saves through the real client: a lost connection, an answer that cannot be read and a 5xx say it is not known if this was saved; a refusal, a missing sign-in token and a failed step before the save still say what is true", async () => {
    const TOKEN = "__Host-prm_csrf=token-1";
    const refused = (reason: string) =>
      `This could not be completed: ${reason}`;

    // 1. Pay a bill: one call, and what the dialog says after each answer.
    const payments: {
      name: string;
      answer: Answer;
      says: string;
      cookie?: string;
    }[] = [
      { name: "the connection was lost", answer: lost, says: SAME_BUTTON },
      {
        name: "the answer is not JSON",
        answer: answers(200, "<html></html>"),
        says: SAME_BUTTON,
      },
      {
        name: "the answer has no id",
        answer: answers(200, { data: {} }),
        says: SAME_BUTTON,
      },
      {
        name: "500",
        answer: refuses(500, "Internal error"),
        says: SAME_BUTTON,
      },
      {
        name: "502",
        answer: answers(502, "<html></html>"),
        says: SAME_BUTTON,
      },
      { name: "401", answer: refuses(401, "Sign in"), says: NOT_SAVED },
      {
        name: "403",
        answer: refuses(403, "Forbidden"),
        says: "You do not have permission to do this.",
      },
      {
        name: "404",
        answer: refuses(404, "Not found"),
        says: "This request is not there, or you cannot see it.",
      },
      {
        name: "409",
        answer: refuses(409, "This bill is paid"),
        says: refused("This bill is paid"),
      },
      {
        name: "422",
        answer: refuses(422, "This month is closed"),
        says: refused("This month is closed"),
      },
      {
        name: "no sign-in token",
        answer: lost,
        says: NOT_SAVED,
        cookie: "",
      },
    ];
    for (const { name, answer, says, cookie } of payments) {
      signInToken(cookie ?? TOKEN);
      const sent = network({ "/supplier-bills/b-2/payments": answer });
      const trip = roundTrip({});
      await sendSave(
        { ...PAY, api: () => ({ payBill: spendingApi.payBill }) },
        trip,
      );
      const after = afterSave(trip);
      compare(
        `${PAY.name}, ${name}`,
        {
          "the saved message": after["the saved message"],
          "the dialog": after["the dialog"],
          "the times it was sent": String(sent.length),
        },
        {
          "the saved message": "not shown",
          "the dialog": `open: ${says}`,
          "the times it was sent": cookie === "" ? "0" : "1",
        },
      );
    }

    // 2. A new expense whose step before the save fails: the expense is not saved.
    signInToken(TOKEN);
    const unavailable = answers(503, "<html></html>");
    const steps: {
      name: string;
      routes: () => Record<string, Answer>;
      /** The calls in their order; "expenses" is the expense itself. */
      calls: string;
    }[] = [];
    for (const [how, failed] of [
      ["no answer", lost],
      ["503", unavailable],
    ] as const) {
      steps.push(
        {
          name: `the new supplier could not be added (${how})`,
          routes: () => ({ "/ledger/suppliers": failed }),
          calls: "suppliers",
        },
        {
          name: `the search for a repeated bill failed (${how})`,
          routes: () => ({
            "/ledger/suppliers": answers(200, { data: { id: "sup-new" } }),
            "/ledger/repeated-bills": failed,
          }),
          calls: "suppliers, repeated-bills",
        },
        {
          // The server refused the expense as a repeated bill, and the search after it failed.
          name: `refused as a repeated bill, and the second search failed (${how})`,
          routes: () => {
            let searches = 0;
            return {
              "/ledger/suppliers": answers(200, { data: { id: "sup-new" } }),
              "/ledger/repeated-bills": () => {
                searches += 1;
                return searches === 1 ? answers(200, { data: [] })() : failed();
              },
              "/ledger/expenses": refuses(
                422,
                "This bill looks entered already",
                "BILL_REPEATED",
              ),
            };
          },
          calls: "suppliers, repeated-bills, expenses, repeated-bills",
        },
      );
    }
    for (const step of steps) {
      const sent = network(step.routes());
      const trip = roundTrip({});
      await sendSave(
        {
          ...NEW_EXPENSE,
          api: () => ({
            // A form of its own: a supplier that was added is remembered with its form.
            form: () => Promise.resolve({ ...FORM }),
            addSupplier: spendingApi.addSupplier,
            recordExpense: spendingApi.recordExpense,
            bill: fakeBillApi({ repeated: billApi.repeated }),
          }),
          open: async () => {
            const dialog = await NEW_EXPENSE.open();
            fireEvent.change(
              within(dialog).getByLabelText(/^Supplier\s?Required$/),
              { target: { value: "New Hardware" } },
            );
            return dialog;
          },
        },
        trip,
      );
      const after = afterSave(trip);
      compare(
        `${NEW_EXPENSE.name}, ${step.name}`,
        {
          "the saved message": after["the saved message"],
          "the dialog": after["the dialog"],
          "the calls sent": sent
            .map((path) => path.replace(/\?.*$/, "").replace(/^.*\//, ""))
            .join(", "),
        },
        {
          "the saved message": "not shown",
          "the dialog": `open: ${NOT_SAVED}`,
          "the calls sent": step.calls,
        },
      );
    }
  });

  it("TEST-FE-2815 (UX-45) Supplier bills, Expenses and Expense requests: when a save gets no clear answer, each of the fourteen dialogs stays open and says it is not known if this was saved, never that it was not saved", async () => {
    const check = async (save: LedgerSave, error: LedgerError) => {
      const trip = roundTrip({ save: error });
      await sendSave(save, trip);
      compare(
        `${save.name}, no clear answer (${String(error.status ?? "no answer")})`,
        afterSave(trip),
        {
          "the saved message": "not shown",
          "the dialog": `open: ${SAME_BUTTON}`,
          "the times it was sent": "1",
        },
      );
    };
    const saves = [
      ...BILL_SAVES,
      ...EXPENSE_SAVES,
      ...REQUEST_SAVES,
      ...SAVES_WITHOUT_READ,
    ];
    expect(saves).toHaveLength(14);
    for (const save of saves) {
      await check(save, new LedgerError());
      await check(save, new LedgerError(503, null));
    }
    const trip = roundTrip({ save: new LedgerError(503, null) });
    await sendSave(PAY_KM, trip);
    compare(
      `${PAY_KM.name}, no clear answer (503)`,
      {
        ...afterSave(trip),
        "the sentence (characters, sha256)": twoNumbers(alertText()),
      },
      {
        "the saved message": "not shown",
        "the sentence (characters, sha256)": SAME_BUTTON_KM,
        "the times it was sent": "1",
      },
    );
  });

  it("TEST-FE-2821 (UX-45, DL-397) Supplier bills and Expenses: after a save with no clear answer Save stays on in the same dialog and sends it again, and closing it reads the list again without the old rows; after a refusal or a save that was never sent it can be sent again, and closing it reads nothing; a read of the page that fails never takes away an open dialog; Add supplier bill is off until the list is read", async () => {
    document.addEventListener("click", focusPressed, true);
    const refuse = SAVES_WITHOUT_READ.filter((save) => save.tab === "expenses");
    const saves = [...BILL_SAVES, ...EXPENSE_SAVES, ...refuse];
    expect(saves).toHaveLength(7);
    /**
     * The button that opened the dialog. While the list is read again, one in a row is gone and
     * Add supplier bill is off, so neither can take the focus back; Record a bill stays on.
     */
    const openers: Record<string, { button: string; stays: boolean }> = {
      "Supplier bills, Add supplier bill": {
        button: "Add supplier bill",
        stays: false,
      },
      "Supplier bills, Pay": { button: "Pay", stays: false },
      "Supplier bills, Reverse payment": {
        button: "Reverse payment",
        stays: false,
      },
      "Expenses, Record a bill": { button: "Record a bill", stays: true },
      "Expenses, Void": { button: "Void", stays: false },
      "Expenses, Approve and post": { button: "Decide", stays: false },
      "Expenses, Refuse": { button: "Decide", stays: false },
    };
    const decide = ["Approve and post", "Refuse"];
    /** One failure for each part of this test, with one line for each state that is wrong. */
    let faults: string[] = [];
    const note = (
      where: string,
      found: Record<string, string>,
      expected: Record<string, string>,
    ) => {
      const wrong = wrongParts(found, expected);
      if (wrong.length > 0) faults.push(`${where}: ${wrong.join(" | ")}`);
    };
    const report = (part: string) => {
      const count = faults.length;
      expect.soft(count, `${part}:\n${faults.join("\n")}\n`).toBe(0);
      faults = [];
    };

    const check = async (
      save: LedgerSave,
      how: string,
      error: LedgerError,
      known: boolean,
      close: "Cancel" | "Escape" = "Cancel",
    ) => {
      const opener = openers[save.name];
      if (opener === undefined) throw new Error(`no opener for ${save.name}`);
      const reads = readsAfterClose();
      const trip = roundTrip({ save: error });
      await sendSave(
        { ...save, api: (one) => ({ ...save.api(one), ...reads.api }) },
        trip,
      );
      const found: Record<string, string> = {};
      const expected: Record<string, string> = {};
      const measure = (part: string, is: string, right: string) => {
        found[part] = is;
        expected[part] = right;
      };
      const dialog = screen.getByRole("dialog");
      const button = (name: string) =>
        within(dialog).getByRole<HTMLButtonElement>("button", { name });
      const state = (name: string) => (button(name).disabled ? "off" : "on");
      const sends = decide.includes(save.send) ? decide : [save.send];

      // 1. The dialog, before and after a field is changed, and after one more press.
      for (const name of sends)
        measure(`the ${name} button`, state(name), "on");
      fireEvent.change(
        at(within(dialog).getAllByLabelText(/^(Amount|Reason)/), 0),
        { target: { value: "10" } },
      );
      for (const name of sends)
        measure(
          `the ${name} button after a field is changed`,
          state(name),
          "on",
        );
      measure("the Cancel button", state("Cancel"), "on");
      if (!known) {
        fireEvent.click(button(save.send));
        await waitFor(() => {
          expect(dialogState()).not.toBe("open");
        });
        measure(
          "the dialog when the button is pressed again",
          dialogState(),
          `open: ${SAME_BUTTON}`,
        );
        for (const name of sends)
          measure(
            `the ${name} button when it is pressed again`,
            state(name),
            "on",
          );
      }
      measure(
        known
          ? "the times it was sent"
          : "the times it was sent when the button is pressed again",
        String(trip.seen.saves),
        known ? "1" : "2",
      );

      // 2. The page, while the list is read again.
      reads.closing();
      if (close === "Escape") fireEvent.keyDown(document, { key: "Escape" });
      else fireEvent.click(button("Cancel"));
      const region =
        save.tab === "bills" ? "Supplier bills to pay" : "Expenses";
      const focus =
        known || opener.stays
          ? `the ${opener.button} button`
          : `the list region ${region}`;
      measure(`the dialog after ${close}`, dialogState(), "closed");
      measure(
        `the old rows after ${close}`,
        document.querySelector("tbody tr") === null ? "gone" : "shown",
        known ? "shown" : "gone",
      );
      measure(
        `the Loading text after ${close}`,
        screen.queryByText("Loading…") === null ? "not shown" : "shown",
        known ? "not shown" : "shown",
      );
      measure(`the focus after ${close}`, focusPlace(), focus);
      const onBills = save.tab === "bills";
      if (onBills)
        measure(
          `the Add supplier bill button after ${close}`,
          buttonState("Add supplier bill"),
          known ? "on" : "off",
        );

      // 3. The page, when the list is read.
      await reads.answer();
      const times = known ? "0" : "1";
      if (onBills)
        measure(
          "the Add supplier bill button when the list is read",
          buttonState("Add supplier bill"),
          "on",
        );
      measure(
        `the list reads after ${close}`,
        String(onBills ? reads.seen.bills : reads.seen.expenses),
        times,
      );
      if (!onBills)
        measure(
          `the reads of the waiting expenses after ${close}`,
          String(reads.seen.expenseHolds),
          times,
        );
      measure(`the form reads after ${close}`, String(reads.seen.form), times);
      measure(
        "the new row of the list",
        screen.queryByText(onBills ? "SB270009" : "EX270009") === null
          ? "not shown"
          : "shown",
        known ? "not shown" : "shown",
      );
      measure("the focus when the list is read", focusPlace(), focus);
      note(`${save.name}, ${how}`, found, expected);
    };

    const lostAnswer = "no clear answer (no answer)";
    for (const save of saves) {
      await check(save, lostAnswer, new LedgerError(), false);
      await check(
        save,
        "no clear answer (503)",
        new LedgerError(503, null),
        false,
      );
      await check(
        save,
        "the server refused the save (422)",
        new LedgerError(422, "This month is closed"),
        true,
      );
      await check(
        save,
        "the save was never sent",
        new LedgerError(null, null, null, false),
        true,
      );
    }
    await check(PAY, lostAnswer, new LedgerError(), false, "Escape");
    report("The dialog after a save, and the page after it is closed");

    // 4. A read of the page that fails while a dialog is open. The page was opened before, so it
    // shows its rows while it reads them again, and a dialog can be opened and sent meanwhile.
    const refusedText = "This could not be completed: This month is closed";
    const refused = new LedgerError(422, "This month is closed");
    const moments: {
      name: string;
      /** The read fails while the save is still running; else after the answer to the save. */
      readFirst: boolean;
      result: LedgerError | null;
      /** What the dialog says after both, and its send button. No text: the save went through. */
      says: string | null;
      send: string;
    }[] = [
      {
        name: "after a save with no clear answer",
        readFirst: false,
        result: new LedgerError(),
        says: SAME_BUTTON,
        send: "on",
      },
      {
        name: "while a save is running that then gets no clear answer",
        readFirst: true,
        result: new LedgerError(),
        says: SAME_BUTTON,
        send: "on",
      },
      {
        name: "after the server refused the save (422)",
        readFirst: false,
        result: refused,
        says: refusedText,
        send: "on",
      },
      {
        name: "while a save is running that then goes through",
        readFirst: true,
        result: null,
        says: null,
        send: "not there",
      },
    ];
    const openDialogs: [LedgerSave, PageRead[]][] = [
      ...BILL_SAVES.map((save): [LedgerSave, PageRead[]] => [
        save,
        ["bills", "form"],
      ]),
      [NEW_EXPENSE, ["expenses", "form"]],
    ];
    expect(openDialogs).toHaveLength(4);
    for (const [save, parts] of openDialogs)
      for (const part of parts)
        for (const moment of moments) {
          cleanup();
          const found: Record<string, string> = {};
          const expected: Record<string, string> = {};
          const measure = (what: string, is: string, right: string) => {
            found[what] = is;
            expected[what] = right;
          };
          const reads = heldReads();
          const sent = heldSave();
          const api = fakeApi({ ...save.api(sent.trip), ...reads.api });
          const page = (active: boolean) => (
            <SpendingPage
              active={active}
              actorId={ME}
              api={api}
              capabilities={OWNER}
              language="en"
              propertyId="prop-1"
              tab={save.tab}
            />
          );
          const { rerender } = render(page(true));
          await settled();
          rerender(page(false));
          reads.hold(part);
          rerender(page(true));
          const dialog = await save.open();
          fireEvent.click(
            within(dialog).getByRole("button", { name: save.send }),
          );
          await settled();

          const open = moment.says === null ? "closed" : `open: ${moment.says}`;
          if (moment.readFirst) {
            await reads.settle("fail");
            measure(
              "the dialog while the save is running",
              dialogState(),
              "open",
            );
            measure(
              `the ${save.send} button while the save is running`,
              buttonState(save.send, true),
              "off",
            );
          } else {
            await sent.settle(moment.result);
            measure(
              "the dialog while the page is still read",
              dialogState(),
              open,
            );
            await reads.settle("fail");
          }
          measure(
            "the Try again button of the failed read",
            buttonState("Try again"),
            "on",
          );
          if (moment.readFirst) await sent.settle(moment.result);
          measure("the dialog", dialogState(), open);
          measure(
            `the ${save.send} button`,
            buttonState(save.send, true),
            moment.send,
          );
          measure("the times it was sent", String(sent.trip.seen.saves), "1");
          if (moment.says === null)
            measure(
              "the saved message",
              document.querySelector(".ui-notice.ok") === null
                ? "not shown"
                : "shown",
              "shown",
            );

          // The person closes the dialog, and reads the page again where it still says failed.
          await pressIfThere("Cancel", true);
          await pressIfThere("Try again");
          const again = dialogState();
          measure(
            "the dialog after it is closed and the page is read again",
            again === "closed"
              ? again
              : `${again}, with the ${save.send} button ${buttonState(save.send, true)}`,
            "closed",
          );
          measure(
            "the rows after the page is read again",
            document.querySelector("tbody tr") === null ? "not shown" : "shown",
            "shown",
          );
          note(
            `${save.name}, the read of the ${part === "form" ? "form" : "list"} fails ${moment.name}`,
            found,
            expected,
          );
        }
    report("An open dialog, when a read of the page fails");

    // 5. Add supplier bill is off until the list is read: a press never does nothing, and no
    // dialog opens later by itself.
    const add = "Add supplier bill";
    for (const when of [
      "the first read of the list",
      "the read after a save with no clear answer",
    ]) {
      cleanup();
      const reads = heldReads();
      const trip = roundTrip({ save: new LedgerError() });
      if (when === "the first read of the list") {
        reads.hold("bills");
        show("bills", fakeApi(reads.api), OWNER);
        await settled();
      } else {
        await sendSave(
          { ...PAY, api: (one) => ({ ...PAY.api(one), ...reads.api }) },
          trip,
        );
        reads.hold("bills");
        await pressIfThere("Cancel", true);
      }
      const found: Record<string, string> = {};
      const look = async (moment: string) => {
        found[`the ${add} button ${moment}`] = buttonState(add);
        await pressIfThere(add);
        found[`the dialog when it is pressed ${moment}`] = dialogState();
      };
      await look("while the list is read");
      await reads.settle("fail");
      await look("after the read failed");
      await pressIfThere("Try again");
      found["the dialog when the list is read"] = dialogState();
      await look("when the list is read");
      note(`Supplier bills, ${when}`, found, {
        [`the ${add} button while the list is read`]: "off",
        "the dialog when it is pressed while the list is read": "closed",
        [`the ${add} button after the read failed`]: "off",
        "the dialog when it is pressed after the read failed": "closed",
        "the dialog when the list is read": "closed",
        [`the ${add} button when the list is read`]: "on",
        "the dialog when it is pressed when the list is read": "open",
      });
    }
    report("Add supplier bill, until the list is read");
  });

  it("TEST-FE-2823 (UX-42, UX-45, DL-397) Expense requests: after a save with no clear answer Save stays on in the same dialog and sends it again, and closing it reads the list, or the open request, again without the old one; after a refusal or a save that was never sent it can be sent again, and closing it reads nothing; a read that fails or a move to the list never takes away an open dialog; Request and Report are off until the list is read", async () => {
    document.addEventListener("click", focusPressed, true);
    const { state, report } = faultList();
    const saves = [
      ...REQUEST_SAVES,
      ...SAVES_WITHOUT_READ.filter((save) => save.tab === "exreqs"),
    ];
    expect(saves).toHaveLength(7);

    interface RequestDialogCase {
      save: LedgerSave;
      /** The button that opens the dialog. */
      opener: string;
      /** A field of the dialog that can be changed; Approve has none. */
      field: RegExp | null;
      /** The request whose page is open; null on the list. */
      number: string | null;
    }
    const caseOf = (
      opener: string,
      field: RegExp | null,
      number: string | null = null,
    ): RequestDialogCase => {
      const name = `Expense requests, ${opener}`;
      const save = saves.find((item) => item.name === name);
      if (save === undefined) throw new Error(`no save ${name}`);
      return { save, opener, field, number };
    };
    const newRequest = caseOf("New Expense request", /^Reason/);
    const advance = caseOf("Give advance", /^Pay the advance from/);
    const reimburse = caseOf("Reimburse staff", /^Pay from/);
    const voidIt = caseOf("Void", /^Reason/, "ER270001");
    const advanceOnPage: RequestDialogCase = {
      ...advance,
      number: "ER270007",
      save: {
        ...advance.save,
        name: "One Expense request, Give advance",
        open: () => openFromHeader("Give advance"),
      },
    };
    const cases = [
      newRequest,
      caseOf("New Expense report", /^Reason/),
      caseOf("Approve", null),
      advance,
      caseOf("Record bill", /^Bill amount/),
      reimburse,
      voidIt,
      advanceOnPage,
    ];
    const adds = ["New Expense request", "New Expense report"];
    const rowsShown = () => document.querySelector("tbody tr") !== null;
    const textShown = (words: string) =>
      screen.queryAllByText(words).length > 0;

    /** Opens the list or one request, with a new page. */
    const open = (number: string | null, api: Partial<SpendingApi>) => {
      cleanup();
      window.location.hash = requestAddress(number);
      show("exreqs", fakeApi(api), OWNER);
    };

    // 1. The dialog after each result, and the page after the dialog is closed.
    const check = async (
      { save, opener, field, number }: RequestDialogCase,
      how: string,
      error: LedgerError,
      known: boolean,
      close: "Cancel" | "Escape" = "Cancel",
    ) => {
      const measure = state(`${save.name}, ${how}`);
      const reads = readsAfterClose();
      const trip = roundTrip({ save: error });
      open(number, { ...save.api(trip), ...reads.api });
      const dialog = await save.open();
      pressSend(save);
      await dialogAnswered(save);

      const sendButton = `the ${save.send} button`;
      measure(sendButton, buttonState(save.send, true), "on");
      if (field !== null) {
        // "1020" is an amount, a reason and a money account.
        fireEvent.change(within(dialog).getByLabelText(field), {
          target: { value: "1020" },
        });
        measure(
          `${sendButton} after a field is changed`,
          buttonState(save.send, true),
          "on",
        );
      }
      measure("the Cancel button", buttonState("Cancel", true), "on");
      if (!known) {
        pressSend(save);
        await dialogAnswered(save);
        measure(
          "the dialog when the button is pressed again",
          dialogState(),
          `open: ${SAME_BUTTON}`,
        );
        measure(
          `${sendButton} when it is pressed again`,
          buttonState(save.send, true),
          "on",
        );
      }
      measure(
        known
          ? "the times it was sent"
          : "the times it was sent when the button is pressed again",
        String(trip.seen.saves),
        known ? "1" : "2",
      );

      // The page, while it is read again.
      reads.closing();
      if (close === "Escape") fireEvent.keyDown(document, { key: "Escape" });
      else
        fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      const region = number ?? "Expense requests";
      const focusNow = () =>
        screen
          .queryAllByRole("region", { name: region })
          .some((place) => place === document.activeElement)
          ? `the section ${region}`
          : focusPlace();
      const focus = known ? `the ${opener} button` : `the section ${region}`;
      measure(`the dialog after ${close}`, dialogState(), "closed");
      if (number === null) {
        measure(
          `the old rows after ${close}`,
          shownText(rowsShown()),
          shownText(known),
        );
        for (const add of adds)
          measure(
            `the ${add} button after ${close}`,
            buttonState(add),
            known ? "on" : "off",
          );
      } else {
        measure(
          `the old request after ${close}`,
          shownText(textShown(OLD_WORDS)),
          shownText(known),
        );
        measure(
          `the ${opener} button of the request after ${close}`,
          buttonState(opener),
          known ? "on" : "not there",
        );
      }
      measure(
        `the Loading text after ${close}`,
        shownText(textShown("Loading…")),
        shownText(!known),
      );
      measure(`the focus after ${close}`, focusNow(), focus);

      // The page, when it is read.
      await reads.answer();
      const times = known ? "0" : "1";
      measure(
        `the list reads after ${close}`,
        String(reads.seen.requests),
        times,
      );
      measure(`the form reads after ${close}`, String(reads.seen.form), times);
      if (number === null) {
        for (const add of adds)
          measure(
            `the ${add} button when the list is read`,
            buttonState(add),
            "on",
          );
        measure(
          "the new row of the list",
          shownText(textShown("ER270009")),
          shownText(!known),
        );
      } else {
        measure(
          `the reads of the request after ${close}`,
          String(reads.seen.request),
          times,
        );
        measure(
          "the new words of the request",
          shownText(textShown(NEW_WORDS)),
          shownText(!known),
        );
      }
      measure("the focus when the page is read", focusNow(), focus);
    };

    const lostAnswer = "no clear answer (no answer)";
    const refused = new LedgerError(422, "This month is closed");
    for (const one of cases) {
      await check(one, lostAnswer, new LedgerError(), false);
      await check(
        one,
        "no clear answer (503)",
        new LedgerError(503, null),
        false,
      );
    }
    await check(
      advance,
      `${lostAnswer}, closed with Escape`,
      new LedgerError(),
      false,
      "Escape",
    );
    report(
      "The dialog after a save with no clear answer, and the page after it is closed",
    );
    for (const one of cases) {
      await check(one, "the server refused the save (422)", refused, true);
      await check(
        one,
        "the save was never sent",
        new LedgerError(null, null, null, false),
        true,
      );
    }
    report(
      "The dialog after a save that is surely not saved, and the page after it is closed",
    );

    // 2. The list was read before the person opened one request. After an unknown result there,
    // the list never shows what it read before.
    {
      const measure = state(
        `${voidIt.save.name}, ${lostAnswer}, closed, and then the list is opened`,
      );
      const reads = readsAfterClose();
      const trip = roundTrip({ save: new LedgerError() });
      open(null, { ...voidIt.save.api(trip), ...reads.api });
      await rowOf("ER270001");
      goToRequests(voidIt.number);
      await voidIt.save.open();
      pressSend(voidIt.save);
      await dialogAnswered(voidIt.save);
      reads.closing();
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      goToRequests(null);
      measure("the old rows", shownText(rowsShown()), "not shown");
      measure("the Loading text", shownText(textShown("Loading…")), "shown");
      await reads.answer();
      measure(
        "the new row when the list is read",
        shownText(textShown("ER270009")),
        "shown",
      );
    }
    report("The list, after an unknown result on the page of one request");

    // 3. Something happens to the page while a dialog is open: a read fails, or the address goes
    // from one request to the list.
    type PageEvent = "requests" | "request" | "form" | "address";
    const eventText: Record<PageEvent, string> = {
      requests: "the read of the list fails",
      request: "the read of the request fails",
      form: "the read of the form fails",
      address: "the address goes to the list",
    };
    const moments: {
      name: string;
      /** It happens while the save is still running; else after the answer to the save. */
      running: boolean;
      result: LedgerError | null;
      /** What the dialog says after both, and its send button. No text: the save went through. */
      says: string | null;
      send: string;
    }[] = [
      {
        name: "after a save with no clear answer",
        running: false,
        result: new LedgerError(),
        says: SAME_BUTTON,
        send: "on",
      },
      {
        name: "while a save is running that then gets no clear answer",
        running: true,
        result: new LedgerError(),
        says: SAME_BUTTON,
        send: "on",
      },
      {
        name: "after the server refused the save (422)",
        running: false,
        result: refused,
        says: "This could not be completed: This month is closed",
        send: "on",
      },
      {
        name: "while a save is running that then goes through",
        running: true,
        result: null,
        says: null,
        send: "not there",
      },
    ];
    const openDialogs: [RequestDialogCase, PageEvent[]][] = [
      [voidIt, ["request", "form", "address"]],
      [advanceOnPage, ["request", "form", "address"]],
      [advance, ["requests", "form"]],
      [newRequest, ["requests", "form"]],
    ];
    for (const [{ save, number }, events] of openDialogs)
      for (const event of events)
        for (const moment of moments) {
          const measure = state(
            `${save.name}, ${eventText[event]} ${moment.name}`,
          );
          const reads = heldReads();
          const sent = heldSave();
          cleanup();
          window.location.hash = requestAddress(number);
          await openAgain(
            "exreqs",
            fakeApi({ ...save.api(sent.trip), ...reads.api }),
            () => {
              if (event !== "address") reads.hold(event);
            },
          );
          await save.open();
          pressSend(save);
          await settled();
          const happen = async () => {
            if (event === "address") {
              goToRequests(null);
              await settled();
              return;
            }
            await reads.settle("fail");
            measure(
              "the Try again button of the failed read",
              buttonState("Try again"),
              "on",
            );
          };
          const sendButton = `the ${save.send} button`;

          if (moment.running) {
            await happen();
            measure(
              "the dialog while the save is running",
              dialogState(),
              "open",
            );
            measure(
              `${sendButton} while the save is running`,
              buttonState(save.send, true),
              "off",
            );
            await sent.settle(moment.result);
          } else {
            await sent.settle(moment.result);
            await happen();
          }
          // A new request opens its own page: the browser tells the address a moment later, and
          // then the page reads the request.
          await settled();
          await settled();
          measure(
            "the dialog",
            dialogState(),
            moment.says === null ? "closed" : `open: ${moment.says}`,
          );
          measure(sendButton, buttonState(save.send, true), moment.send);
          measure("the times it was sent", String(sent.trip.seen.saves), "1");
          if (moment.says === null)
            measure(
              "the saved message",
              shownText(document.querySelector(".ui-notice.ok") !== null),
              "shown",
            );

          // The person closes the dialog, and reads the page again where it still says failed.
          await pressIfThere("Cancel", true);
          await pressIfThere("Try again");
          const again = dialogState();
          measure(
            "the dialog after it is closed and the page is read again",
            again === "closed"
              ? again
              : `${again}, with ${sendButton} ${buttonState(save.send, true)}`,
            "closed",
          );
          measure(
            "the list or the request after the page is read again",
            shownText(rowsShown() || textShown("Steps")),
            "shown",
          );
        }
    report("An open dialog, when a read fails or the address goes to the list");

    // 4. Request and Report are off until the list is read: a press never does nothing, and no
    // dialog opens later by itself.
    for (const add of adds)
      for (const first of [true, false]) {
        const measure = state(
          `Expense requests, ${add}, ${first ? "the first read of the list" : "the read after a save with no clear answer"}`,
        );
        const reads = heldReads();
        if (first) {
          reads.hold("requests");
          open(null, reads.api);
          await settled();
        } else {
          const trip = roundTrip({ save: new LedgerError() });
          open(null, { ...reimburse.save.api(trip), ...reads.api });
          await reimburse.save.open();
          pressSend(reimburse.save);
          await dialogAnswered(reimburse.save);
          reads.hold("requests");
          await pressIfThere("Cancel", true);
        }
        const look = async (moment: string, button: string, after: string) => {
          measure(`the ${add} button ${moment}`, buttonState(add), button);
          await pressIfThere(add);
          measure(
            `the dialog when it is pressed ${moment}`,
            dialogState(),
            after,
          );
        };
        measure("the list reads that are open", String(reads.open()), "1");
        await look("while the list is read", "off", "closed");
        if (reads.open() > 0) await reads.settle("fail");
        await look("after the read failed", "off", "closed");
        await pressIfThere("Try again");
        measure("the dialog when the list is read", dialogState(), "closed");
        await look("when the list is read", "on", "open");
      }
    report("Request and Report, until the list is read");
  });

  it("TEST-FE-2829 (UX-45, DL-397) Supplier bills, Expenses and Expense requests on a phone: Back while a save is running leaves each of the fourteen dialogs open, so a save with no clear answer still says so and Save stays on; Back then closes the dialog, and the list or the open request is read again", async () => {
    // A window under 640 px: the dialog is one step of the browser history.
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === PHONE,
    }));
    const { state, report } = faultList();
    const saves = [
      ...BILL_SAVES,
      ...EXPENSE_SAVES,
      ...REQUEST_SAVES,
      ...SAVES_WITHOUT_READ,
    ];
    expect(saves).toHaveLength(14);

    const check = async (
      save: LedgerSave,
      how: string,
      result: LedgerError | null,
      /** What the dialog says after the answer, and its send button. No text: it was saved. */
      says: string | null,
      send: string,
      /** How many times the list, or the open request, is read when the dialog is closed. */
      times: string,
    ) => {
      const measure = state(`${save.name}, ${how}`);
      await leavePhonePage();
      const reads = readsAfterClose();
      const sent = heldSave();
      window.location.hash = "";
      show(
        save.tab,
        fakeApi({ ...save.api(sent.trip), ...reads.api }),
        OWNER,
        save.language,
      );
      await save.open();
      expect(
        onDialogStep(),
        `${save.name}: no history step on a phone, so Back cannot be tested`,
      ).toBe(true);
      const address = window.location.hash;
      pressSend(save);
      await waitFor(() => {
        expect(sent.trip.seen.saves, `${save.name}: nothing was sent`).toBe(1);
      });

      await pressPhoneBack();
      measure(
        "the dialog after Back while the save is running",
        dialogState(),
        "open",
      );
      measure("the address after Back", window.location.hash, address);

      await sent.settle(result);
      measure(
        "the dialog after the answer",
        dialogState(),
        says === null ? "closed" : `open: ${says}`,
      );
      measure(
        `the ${save.send} button of the dialog after the answer`,
        buttonState(save.send, true),
        send,
      );
      measure("the times it was sent", String(sent.trip.seen.saves), "1");
      measure(
        "the saved message",
        shownText(document.querySelector(".ui-notice.ok") !== null),
        shownText(says === null),
      );
      if (says === null) return;

      // Back once more, now that no save is running.
      reads.closing();
      if (dialogState() !== "closed") await pressPhoneBack();
      measure("the dialog after the next Back", dialogState(), "closed");
      await reads.answer();
      const list = save.tab === "exreqs" ? "requests" : save.tab;
      measure(
        "the list reads after the next Back",
        String(reads.seen[list]),
        times,
      );
      if (address !== "")
        measure(
          "the reads of the open request after the next Back",
          String(reads.seen.request),
          times,
        );
    };

    for (const save of saves)
      await check(
        save,
        "no clear answer",
        new LedgerError(),
        SAME_BUTTON,
        "on",
        "1",
      );
    await check(PAY, "the save goes through", null, null, "not there", "0");
    await check(
      PAY,
      "the server refuses the save (422)",
      new LedgerError(422, "This month is closed"),
      "This could not be completed: This month is closed",
      "on",
      "0",
    );
    await leavePhonePage();
    report("The phone's Back while a save is running");
  });
});

/* ---------- DL-397: a save that reaches the server twice with one key is recorded once ---------- */

/** The twelve saves of the real client. */
const REAL_SAVES: Partial<SpendingApi> = {
  addSupplier: spendingApi.addSupplier,
  submitRequest: spendingApi.submitRequest,
  decide: spendingApi.decide,
  giveAdvance: spendingApi.giveAdvance,
  recordBill: spendingApi.recordBill,
  payBack: spendingApi.payBack,
  voidRequest: spendingApi.voidRequest,
  recordExpense: spendingApi.recordExpense,
  decideExpenseHold: spendingApi.decideExpenseHold,
  voidExpense: spendingApi.voidExpense,
  payBill: spendingApi.payBill,
  reverseBillPayment: spendingApi.reverseBillPayment,
};

interface SentSave {
  path: string;
  key: string | null;
  body: string;
}

/** Answers each save by its path, and keeps the path, the key and the body that were sent. */
function keptSaves(answer: (path: string) => Answer): SentSave[] {
  const sent: SentSave[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      sent.push({
        path,
        key: new Headers(init?.headers).get("Idempotency-Key"),
        body: typeof init?.body === "string" ? init.body : "",
      });
      return answer(path)();
    }),
  );
  return sent;
}

function keyForm(save: SentSave | undefined): string {
  if (save === undefined) return "nothing was sent";
  if (save.key === null) return "none";
  return UUID.test(save.key) ? "a UUID" : `not a UUID: ${save.key}`;
}

/** The key of a save beside the key of an earlier one: "the same key" or "another key". */
function keyBeside(
  save: SentSave | undefined,
  earlier: SentSave | undefined,
): string {
  const form = keyForm(save);
  if (form !== "a UUID") return form;
  return save?.key === earlier?.key ? "the same key" : "another key";
}

/** Changes the first field of the dialog that the save sends. False when it has none. */
function changeField(): boolean {
  const field = within(screen.getByRole("dialog")).queryAllByLabelText<
    HTMLInputElement | HTMLSelectElement
  >(/^(Amount|Bill amount|Reason|Pay from|Pay the advance from)/)[0];
  if (field === undefined) return false;
  const value =
    field instanceof HTMLSelectElement
      ? [...field.options].find((option) => !option.selected)?.value
      : "10";
  fireEvent.change(field, { target: { value } });
  return true;
}

async function sendAndWait(save: LedgerSave): Promise<void> {
  pressSend(save);
  await dialogAnswered(save);
}

/** The save with this name, one of the fourteen. */
function saveNamed(name: string): LedgerSave {
  const save = [
    ...BILL_SAVES,
    ...EXPENSE_SAVES,
    ...REQUEST_SAVES,
    ...SAVES_WITHOUT_READ,
  ].find((item) => item.name === name);
  if (save === undefined) throw new Error(`no save ${name}`);
  return save;
}

/** Opens the dialog on a new page: its saves go through the real client, its reads are made up. */
async function openReal(
  save: LedgerSave,
  extra: Partial<SpendingApi> = {},
): Promise<ReturnType<typeof readsAfterClose>> {
  cleanup();
  window.location.hash = "";
  const reads = readsAfterClose();
  show(
    save.tab,
    fakeApi({ ...reads.api, ...REAL_SAVES, ...extra }),
    OWNER,
    save.language,
  );
  await save.open();
  return reads;
}

/** Presses the send button, and waits until nothing runs: Cancel is off only while a save runs. */
async function sendAndFinish(save: LedgerSave): Promise<void> {
  pressSend(save);
  await waitFor(() => {
    expect(
      buttonState("Cancel", true),
      `${save.name}: the save does not end`,
    ).not.toBe("off");
  });
}

/** Presses Cancel, and gives how many times the list is read after it. */
async function listReadsAfterCancel(
  save: LedgerSave,
  reads: ReturnType<typeof readsAfterClose>,
): Promise<string> {
  reads.closing();
  await pressIfThere("Cancel", true);
  await reads.answer();
  return String(reads.seen[save.tab === "exreqs" ? "requests" : save.tab]);
}

/** The input of a save beside the input of an earlier one. */
function inputBeside(
  save: SentSave | undefined,
  earlier: SentSave | undefined,
): string {
  if (save === undefined) return "nothing was sent";
  return save.path === earlier?.path && save.body === earlier.body
    ? "the same input"
    : "another input";
}

function savedMessage(): string {
  return (
    document.querySelector(".ui-notice.ok")?.textContent.trim() ?? "not shown"
  );
}

const SIGNED_IN = "__Host-prm_csrf=token-1";
const recorded = answers(200, { data: { id: "new-record", waiting: false } });
/** The answers of the server that name nothing of the Ledger, with their real codes. */
const signedOut = refuses(401, "Sign in", "UNAUTHORIZED");
const plain403 = refuses(403, "Not permitted", "FORBIDDEN");
/** The key is stored with another save. */
const reusedKey = refuses(409, "Already used", "IDEMPOTENCY_KEY_REUSED");
const notReady = refuses(503, "Not available", "SERVICE_UNAVAILABLE");

describe("The key of a save (DL-397)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("TEST-FE-2835 (DL-397) Supplier bills, Expenses and Expense requests through the real client: each of the fourteen dialogs sends an Idempotency-Key, the same one on every press and another one in a new dialog; a new supplier has a key of its own, and the same supplier goes again with the same key until the answer is clear", async () => {
    signInToken("__Host-prm_csrf=token-1");
    const { state, report } = faultList();
    const refused = refuses(422, "This month is closed");
    const saves = [
      ...BILL_SAVES,
      ...EXPENSE_SAVES,
      ...REQUEST_SAVES,
      ...SAVES_WITHOUT_READ,
    ];
    expect(saves).toHaveLength(14);
    const open = async (save: LedgerSave, extra: Partial<SpendingApi> = {}) => {
      cleanup();
      window.location.hash = "";
      show(
        save.tab,
        fakeApi({ ...save.api(roundTrip({})), ...REAL_SAVES, ...extra }),
        OWNER,
      );
      await save.open();
    };
    const openNew = async (save: LedgerSave) => {
      await pressIfThere("Cancel", true);
      await save.open();
    };

    // 1. Each dialog: a refused save, the same dialog again with a changed field, a new dialog.
    for (const save of saves) {
      const measure = state(save.name);
      const sent = keptSaves(() => refused);
      await open(save);
      await sendAndWait(save);
      const changed = changeField();
      await sendAndWait(save);
      await openNew(save);
      await sendAndWait(save);
      const [first, second, inNewDialog] = sent;
      measure("the times it was sent", String(sent.length), "3");
      measure(
        "the second send",
        first?.body === second?.body ? "not changed" : "changed",
        changed ? "changed" : "not changed",
      );
      measure("the key of the first send", keyForm(first), "a UUID");
      measure(
        "the key of the second send of the same dialog",
        keyBeside(second, first),
        "the same key",
      );
      measure(
        "the key of a new dialog",
        keyBeside(inNewDialog, first),
        "another key",
      );
    }
    report("The key of each dialog");

    // 2. Approve and Refuse of a waiting expense are one dialog, so they share one key.
    {
      const saveOf = (name: string): LedgerSave => {
        const save = saves.find((item) => item.name === name);
        if (save === undefined) throw new Error(`no save ${name}`);
        return save;
      };
      const approve = saveOf("Expenses, Approve and post");
      const measure = state("Expenses, Refuse after a refused Approve");
      const sent = keptSaves(() => refused);
      await open(approve);
      await sendAndWait(approve);
      typeReason(screen.getByRole("dialog"));
      await sendAndWait(saveOf("Expenses, Refuse"));
      const [first, second] = sent;
      measure("the times it was sent", String(sent.length), "2");
      measure("the key of Approve", keyForm(first), "a UUID");
      measure("the key of Refuse", keyBeside(second, first), "the same key");
    }
    report("The key of a waiting expense");

    // 3. A new supplier. The expense after it is always refused, so nothing reads the form again.
    {
      let supplierAnswer: Answer = lost;
      const sent = keptSaves((path) =>
        path.includes("/ledger/suppliers") ? supplierAnswer : refused,
      );
      const added = answers(200, { data: { id: "sup-new" } });
      // A form of its own: a supplier that was sent is remembered with its form.
      await open(NEW_EXPENSE, { form: () => Promise.resolve({ ...FORM }) });
      /** Types the supplier, presses Save and gives what was sent for it. */
      const sendWith = async (name: string, answer: Answer) => {
        supplierAnswer = answer;
        fireEvent.change(
          within(screen.getByRole("dialog")).getByLabelText(
            /^Supplier\s?Required$/,
          ),
          { target: { value: name } },
        );
        const before = sent.length;
        await sendAndWait(NEW_EXPENSE);
        const now = sent.slice(before);
        return {
          supplier: now.find((one) => one.path.includes("/ledger/suppliers")),
          expense: now.find((one) => one.path.includes("/ledger/expenses")),
        };
      };
      const nameOf = (save: SentSave | undefined) =>
        save === undefined
          ? "nothing was sent"
          : (JSON.parse(save.body) as { name: string }).name;

      const first = await sendWith("New Hardware", lost);
      const measureFirst = state("A new supplier, the first send");
      measureFirst("its key", keyForm(first.supplier), "a UUID");
      measureFirst("its name", nameOf(first.supplier), "New Hardware");
      const again = (where: string, supplier: SentSave | undefined) => {
        const measure = state(
          `The same supplier after a lost answer, ${where}`,
        );
        measure("its key", keyBeside(supplier, first.supplier), "the same key");
        measure("its name", nameOf(supplier), "New Hardware");
      };
      again("the next press", (await sendWith("New Hardware", lost)).supplier);
      again(
        "only the capitals changed",
        (await sendWith("NEW hardware", lost)).supplier,
      );
      await openNew(NEW_EXPENSE);
      const inNewDialog = await sendWith("new hardware", added);
      again("from a new dialog", inNewDialog.supplier);
      state("The expense after the new supplier")(
        "its key beside the key of the supplier",
        keyBeside(inNewDialog.expense, inNewDialog.supplier),
        "another key",
      );

      const other = await sendWith("Kim paint shop", refuses(422, "Not now"));
      const measureOther = state("Another new supplier, refused");
      measureOther(
        "its key beside the key of the first supplier",
        keyBeside(other.supplier, first.supplier),
        "another key",
      );
      measureOther("its name", nameOf(other.supplier), "Kim paint shop");
      const corrected = await sendWith("Kim Paint Shop", added);
      const measureCorrected = state(
        "The refused supplier with its name corrected",
      );
      measureCorrected(
        "its key",
        keyBeside(corrected.supplier, other.supplier),
        "the same key",
      );
      measureCorrected(
        "its name",
        nameOf(corrected.supplier),
        "Kim Paint Shop",
      );
      measureCorrected(
        "the key of the expense beside the key of the supplier",
        keyBeside(corrected.expense, corrected.supplier),
        "another key",
      );
    }
    report("The key of a new supplier");
  });

  it("TEST-FE-2847 (DL-397) a new supplier after a lost answer: when the next answer says nothing about the first send (a 401, a plain 403, a 404, a reused key or a 422 for a bad body), the press after it sends the same key and the name as first sent; after the Ledger's own refusal it sends the same key and the name as it is now", async () => {
    signInToken("__Host-prm_csrf=token-1");
    const { state, report } = faultList();
    const FIRST = "New Hardware";
    const NOW = "NEW hardware";
    const cases: [name: string, answer: Answer, nextName: string][] = [
      ["a 401", refuses(401, "Sign in", "UNAUTHORIZED"), FIRST],
      ["a plain 403", refuses(403, "Not permitted", "FORBIDDEN"), FIRST],
      ["a 404", refuses(404, "Not found", "NOT_FOUND"), FIRST],
      [
        "a 409 for a reused key",
        refuses(409, "Already used", "IDEMPOTENCY_KEY_REUSED"),
        FIRST,
      ],
      [
        "a 422 for a bad body",
        refuses(422, "Not the schema", "VALIDATION_ERROR"),
        FIRST,
      ],
      ["a 422 with no code", answers(422, { detail: "Not valid" }), FIRST],
      [
        "a 403 of the Ledger",
        refuses(403, "No right", "LEDGER_MONEY_REFUSED"),
        NOW,
      ],
      [
        "a 409 of the Ledger",
        refuses(409, "Already there", "LEDGER_MONEY_CONFLICT"),
        NOW,
      ],
      [
        "a 422 of the Ledger",
        refuses(422, "Not valid", "LEDGER_MONEY_INVALID"),
        NOW,
      ],
    ];
    for (const [name, answer, nextName] of cases) {
      let supplierAnswer: Answer = lost;
      const sent = keptSaves(() => supplierAnswer);
      cleanup();
      // A form of its own: a supplier that was sent is remembered with its form.
      show(
        NEW_EXPENSE.tab,
        fakeApi({
          ...REAL_SAVES,
          form: () => Promise.resolve({ ...FORM }),
        }),
        OWNER,
      );
      await NEW_EXPENSE.open();
      const sendWith = async (typed: string, next: Answer) => {
        supplierAnswer = next;
        fireEvent.change(
          within(screen.getByRole("dialog")).getByLabelText(
            /^Supplier\s?Required$/,
          ),
          { target: { value: typed } },
        );
        await sendAndWait(NEW_EXPENSE);
      };
      await sendWith(FIRST, lost);
      await sendWith(FIRST, answer);
      await sendWith(NOW, lost);

      const measure = state(`A lost answer, and then ${name}`);
      // The supplier never goes through, so the expense is never sent.
      measure(
        "what was sent",
        sent.map((save) => save.path.replace(/^.*\//, "")).join(", "),
        "suppliers, suppliers, suppliers",
      );
      const [first, , third] = sent;
      measure("the key of the first send", keyForm(first), "a UUID");
      measure(
        "the key of the press after it",
        keyBeside(third, first),
        "the same key",
      );
      measure(
        "the name of the press after it",
        third === undefined
          ? "nothing was sent"
          : (JSON.parse(third.body) as { name: string }).name,
        nextName,
      );
    }
    report("A new supplier after a lost answer and one more answer");
  });

  it("TEST-FE-2849 (DL-397) a form with its bill, after an earlier try with no clear answer, is sent without the first search for a repeated bill, and after BILL_REPEATED it still searches and gives the repeats", async () => {
    const repeatedBill = new LedgerError(
      422,
      "This bill looks entered already",
      "BILL_REPEATED",
    );
    const trySend = async (notKnown: boolean | undefined, refusal?: Error) => {
      const calls: string[] = [];
      const result = await sendWithBill(
        fakeBillApi({
          repeated: () => {
            calls.push("search");
            return Promise.resolve([SEEN]);
          },
        }),
        "prop-1",
        EMPTY_BILL,
        {
          currency: "USD",
          spent_on: "2027-02-09",
          supplier_id: "sup-1",
          amount_cents: 250,
          riel_amount: null,
          bill_number: null,
          skip_request: null,
          skip_expense: null,
        },
        () => {
          calls.push("send");
          return refusal === undefined
            ? Promise.resolve("x-2")
            : Promise.reject(refusal);
        },
        notKnown,
      );
      return { calls: calls.join(", "), result };
    };

    // The search would find the first try, so it is left out; the server answers the same save.
    expect
      .soft(await trySend(true), "after no clear answer, and the save works")
      .toEqual({ calls: "send", result: { sent: "x-2" } });
    expect
      .soft(
        await trySend(true, repeatedBill),
        "after no clear answer, and the server finds another bill like it",
      )
      .toEqual({ calls: "send, search", result: { repeats: [SEEN] } });
    // No earlier try, or a caller that does not say: the search comes first.
    for (const notKnown of [false, undefined])
      expect
        .soft(
          await trySend(notKnown),
          `notKnown is ${String(notKnown)}, and the bill repeats one`,
        )
        .toEqual({ calls: "search", result: { repeats: [SEEN] } });
  });

  it("TEST-FE-2851 (UX-45, DL-397) Supplier bills, Expenses and Expense requests through the real client: after no clear answer Save stays on in each of the fourteen dialogs, and the second press sends the same key and the same input and is saved; after each other answer to a second press the dialog says what is true, and Save is on only where a press can help", async () => {
    const { state, report } = faultList();
    const saves = [
      ...BILL_SAVES,
      ...EXPENSE_SAVES,
      ...REQUEST_SAVES,
      ...SAVES_WITHOUT_READ,
    ];
    expect(saves).toHaveLength(14);

    // 1. Each dialog: no clear answer, and the same button again.
    signInToken(SIGNED_IN);
    for (const save of saves) {
      const measure = state(save.name);
      let answer: Answer = lost;
      const sent = keptSaves(() => answer);
      await openReal(save, {
        // A request with no entry yet, so the saved message has — for each number.
        request: (_property, number) =>
          Promise.resolve({
            ...detailOf(number),
            advance: null,
            expenses: [],
          }),
      });
      await sendAndWait(save);
      measure(
        `the ${save.send} button after no clear answer`,
        buttonState(save.send, true),
        "on",
      );
      measure(
        "the dialog after no clear answer",
        dialogState(),
        `open: ${SAME_BUTTON}`,
      );
      answer = recorded;
      await sendAndWait(save);
      const [first, second] = sent;
      measure("the times it was sent", String(sent.length), "2");
      measure("the key of the first press", keyForm(first), "a UUID");
      measure(
        "the key of the second press",
        keyBeside(second, first),
        "the same key",
      );
      measure(
        "the input of the second press",
        inputBeside(second, first),
        "the same input",
      );
      measure("the dialog after the second press", dialogState(), "closed");
      measure("the saved message", savedMessage(), save.saved);
    }
    report("The same button again after no clear answer");

    // 2. Pay: what the dialog says after the last of its presses, and its button.
    const refused = (reason: string) =>
      `This could not be completed: ${reason}`;
    type Press = Answer | "no sign-in token";
    const rows: [
      name: string,
      presses: Press[],
      says: string,
      send: "on" | "off",
    ][] = [
      // The Ledger's own refusals: this press was not saved, and the reason shows.
      [
        "then a 403 of the Ledger",
        [lost, refuses(403, "No right", "LEDGER_MONEY_REFUSED")],
        "You do not have permission to do this.",
        "on",
      ],
      [
        "then a 409 of the Ledger",
        [lost, refuses(409, "This bill is paid", "LEDGER_MONEY_CONFLICT")],
        refused("This bill is paid"),
        "on",
      ],
      ...[
        "LEDGER_MONEY_INVALID",
        "BILL_NEEDED",
        "BILL_PHOTO_NOT_FOUND",
        "EXPENSE_OWNER_NOTE_NEEDED",
      ].map((code): (typeof rows)[number] => [
        `then a 422 of the Ledger (${code})`,
        [lost, refuses(422, "This month is closed", code)],
        refused("This month is closed"),
        "on",
      ]),
      // The key is stored: an earlier try was saved, and this press changed nothing.
      ["then a 409 for a reused key", [lost, reusedKey], EARLIER_SAVED, "off"],
      [
        "a 409 for a reused key at the first press",
        [reusedKey],
        EARLIER_SAVED,
        "off",
      ],
      // Any other 4xx says nothing about the first try.
      ["then a 401", [lost, signedOut], NOT_KNOWN, "off"],
      ["then a plain 403", [lost, plain403], NOT_KNOWN, "off"],
      [
        "then a 404",
        [lost, refuses(404, "Not found", "NOT_FOUND")],
        NOT_KNOWN,
        "off",
      ],
      [
        "then a 400",
        [lost, refuses(400, "Not JSON", "BAD_REQUEST")],
        NOT_KNOWN,
        "off",
      ],
      [
        "then a 422 for a bad body",
        [lost, refuses(422, "Not the schema", "VALIDATION_ERROR")],
        NOT_KNOWN,
        "off",
      ],
      [
        "then a 422 with no code",
        [lost, answers(422, { detail: "Not valid" })],
        NOT_KNOWN,
        "off",
      ],
      [
        "then a plain 409",
        [lost, refuses(409, "Conflict", "CONFLICT")],
        NOT_KNOWN,
        "off",
      ],
      [
        "then a 429",
        [lost, refuses(429, "Too many", "HTTP_ERROR")],
        NOT_KNOWN,
        "off",
      ],
      [
        "then a 422 of the Ledger, and then a 401",
        [
          lost,
          refuses(422, "This month is closed", "LEDGER_MONEY_INVALID"),
          signedOut,
        ],
        NOT_KNOWN,
        "off",
      ],
      // Again no clear answer, or this press was never sent.
      ["then a 503", [lost, notReady], SAME_BUTTON, "on"],
      ["then a 500", [lost, refuses(500, "Internal error")], SAME_BUTTON, "on"],
      ["then no answer", [lost, lost], SAME_BUTTON, "on"],
      [
        "then an answer that is not JSON",
        [lost, answers(200, "<html></html>")],
        SAME_BUTTON,
        "on",
      ],
      [
        "then an answer with no id",
        [lost, answers(200, { data: {} })],
        SAME_BUTTON,
        "on",
      ],
      [
        "then a press with no sign-in token",
        [lost, "no sign-in token"],
        SAME_BUTTON,
        "on",
      ],
    ];
    for (const [name, presses, says, send] of rows) {
      const measure = state(
        `${PAY.name}, ${presses.length > 1 ? "no clear answer, " : ""}${name}`,
      );
      let answer: Answer = lost;
      const sent = keptSaves(() => answer);
      const reads = await openReal(PAY);
      for (const press of presses) {
        signInToken(press === "no sign-in token" ? "" : SIGNED_IN);
        if (press !== "no sign-in token") answer = press;
        await sendAndWait(PAY);
      }
      measure("the dialog", dialogState(), `open: ${says}`);
      measure("the Pay button", buttonState("Pay", true), send);
      measure(
        "the times it was sent",
        String(sent.length),
        String(presses.filter((press) => press !== "no sign-in token").length),
      );
      const first = sent[0];
      measure(
        "a press with another key or another input",
        shownText(
          sent.some(
            (one) =>
              keyBeside(one, first) !== "the same key" ||
              inputBeside(one, first) !== "the same input",
          ),
        ),
        "not shown",
      );
      measure("the saved message", savedMessage(), "not shown");
      measure(
        "the list reads after Cancel",
        await listReadsAfterCancel(PAY, reads),
        "1",
      );
      measure("the dialog after Cancel", dialogState(), "closed");
    }
    report("Pay, after each answer to a second press");

    // 3. The sentences in Khmer.
    signInToken(SIGNED_IN);
    {
      const measure = state(PAY_KM.name);
      const part = (after: string) =>
        `the sentence after ${after} (characters, sha256)`;
      let answer: Answer = lost;
      keptSaves(() => answer);
      for (const [last, says, after] of [
        [reusedKey, EARLIER_SAVED_KM, "a reused key"],
        [signedOut, twoNumbers(NOT_KNOWN_KM), "a 401"],
      ] as const) {
        answer = lost;
        await openReal(PAY_KM);
        await sendAndWait(PAY_KM);
        measure(
          part("no clear answer"),
          twoNumbers(alertText()),
          SAME_BUTTON_KM,
        );
        answer = last;
        await sendAndWait(PAY_KM);
        measure(part(after), twoNumbers(alertText()), says);
      }
    }
    report("Pay in Khmer");
  });

  it("TEST-FE-2853 (UX-45, DL-397) the bill forms and the waiting expense after no clear answer: the second press makes no search for a repeated bill, and a real repeat still warns; with a changed field, a new supplier, a new photo or Refuse after Approve it sends the same key; a supplier step or a search that fails never says that this was not saved, and never that an earlier try was saved", async () => {
    const { state, report } = faultList();
    const forms: {
      save: LedgerSave;
      /** The name of its photo field. */
      photo: string;
      /** The last part of the address of its save. */
      call: string;
      /** It can add a new supplier. */
      supplier: boolean;
    }[] = [
      {
        save: NEW_EXPENSE,
        photo: "record_expense",
        call: "expenses",
        supplier: true,
      },
      {
        save: saveNamed("Supplier bills, Add supplier bill"),
        photo: "supplier_bill",
        call: "expenses",
        supplier: true,
      },
      {
        save: saveNamed("Expense requests, New Expense report"),
        photo: "urgent_report",
        call: "expense-requests",
        supplier: true,
      },
      {
        save: saveNamed("Expense requests, Record bill"),
        photo: "bring_bill",
        call: "bill",
        supplier: false,
      },
    ];
    type BillForm = (typeof forms)[number];
    const withSupplier = forms.filter((form) => form.supplier);
    const repeatedBill = refuses(
      422,
      "This bill looks entered already",
      "BILL_REPEATED",
    );

    /** Opens the form and sends it once, with no clear answer. */
    const openAndLose = async ({ save, call }: BillForm) => {
      signInToken(SIGNED_IN);
      const server: Record<"save" | "search" | "supplier", Answer> = {
        save: lost,
        search: answers(200, { data: [] }),
        supplier: answers(200, { data: { id: "sup-new" } }),
      };
      const sent = keptSaves((path) => {
        if (path.includes("/ledger/suppliers")) return server.supplier;
        if (path.includes("/ledger/repeated-bills")) return server.search;
        return server.save;
      });
      const reads = await openReal(save, {
        // A form of its own: a supplier that was sent is remembered with its form.
        form: () => Promise.resolve({ ...FORM }),
        bill: fakeBillApi({ repeated: billApi.repeated }),
      });
      await sendAndFinish(save);
      const callOf = (one: SentSave) =>
        one.path.replace(/\?.*$/, "").replace(/^.*\//, "");
      return {
        server,
        reads,
        /** The calls after the first press, in their order. */
        callsAfter: () => sent.slice(2).map(callOf).join(", "),
        /** The sends of the form itself. */
        saves: () => sent.filter((one) => callOf(one) === call),
        suppliers: () => sent.filter((one) => callOf(one) === "suppliers"),
      };
    };
    const typeSupplier = () => {
      fireEvent.change(
        within(screen.getByRole("dialog")).getByLabelText(
          /^Supplier(\s?Required| \(if known\))$/,
        ),
        { target: { value: "New Hardware" } },
      );
    };

    for (const form of forms) {
      const { save, call } = form;
      // 1. The same button again: the search would find the first try, so it is left out.
      {
        const measure = state(`${save.name}, and the second press is saved`);
        const { server, callsAfter, saves } = await openAndLose(form);
        server.save = recorded;
        await sendAndFinish(save);
        const [first, second] = saves();
        measure("the calls of the second press", callsAfter(), call);
        measure("its key", keyBeside(second, first), "the same key");
        measure("its input", inputBeside(second, first), "the same input");
        measure("the dialog", dialogState(), "closed");
        measure(
          "the saved message",
          shownText(savedMessage() !== "not shown"),
          "shown",
        );
      }
      // 2. The server finds another bill like it: the warning, and then a reason.
      {
        const measure = state(`${save.name}, and the bill repeats another one`);
        const { server, callsAfter, saves } = await openAndLose(form);
        server.save = repeatedBill;
        server.search = answers(200, { data: [SEEN] });
        await sendAndFinish(save);
        const dialog = within(screen.getByRole("dialog"));
        measure(
          "the calls of the second press",
          callsAfter(),
          `${call}, repeated-bills`,
        );
        measure(
          "the warning",
          shownText(
            dialog.queryByText("This bill looks entered already.") !== null,
          ),
          "shown",
        );
        measure("the dialog", dialogState(), "open");
        measure(`the ${save.send} button`, buttonState(save.send, true), "on");
        const why = dialog.queryByLabelText(/^Why send it again/);
        if (why !== null)
          fireEvent.change(why, { target: { value: "Bought twice" } });
        server.save = recorded;
        await sendAndFinish(save);
        const [first, , third] = saves();
        measure(
          "the calls with the reason",
          callsAfter(),
          `${call}, repeated-bills, ${call}`,
        );
        measure(
          "the key with the reason",
          keyBeside(third, first),
          "the same key",
        );
        measure(
          "the reason",
          shownText(third?.body.includes("Bought twice") === true),
          "shown",
        );
        measure("the dialog with the reason", dialogState(), "closed");
      }
    }
    report("The bill forms, the second press and the repeated bill");

    // 3. The person changes something before the second press. The server keeps the first try when
    // it was saved, and else saves the second one.
    const outcomes: [name: string, answer: Answer, dialog: string][] = [
      ["the first try was saved", reusedKey, `open: ${EARLIER_SAVED}`],
      ["the first try was not saved", recorded, "closed"],
    ];
    const changes: [
      name: string,
      forms: BillForm[],
      change: (form: BillForm) => Promise<void> | void,
    ][] = [
      [
        "a changed field",
        forms,
        () => {
          changeField();
        },
      ],
      ["a new supplier", withSupplier, typeSupplier],
      [
        "a new photo",
        forms,
        ({ photo }) => addBillPhoto(screen.getByRole("dialog"), photo, 2),
      ],
    ];
    for (const [what, changed, change] of changes)
      for (const form of changed)
        for (const [outcome, answer, after] of outcomes) {
          const { save, call } = form;
          const measure = state(`${save.name}, ${what}, ${outcome}`);
          const { server, reads, callsAfter, saves, suppliers } =
            await openAndLose(form);
          await change(form);
          server.save = answer;
          await sendAndFinish(save);
          const [first, second] = saves();
          const isNew = what === "a new supplier";
          measure(
            "the calls of the second press",
            callsAfter(),
            isNew ? `suppliers, ${call}` : call,
          );
          measure("its key", keyBeside(second, first), "the same key");
          measure("its input", inputBeside(second, first), "another input");
          if (isNew)
            measure(
              "the key of the supplier beside the key of the form",
              keyBeside(suppliers()[0], first),
              "another key",
            );
          measure("the dialog", dialogState(), after);
          if (after === "closed") continue;
          measure(
            `the ${save.send} button`,
            buttonState(save.send, true),
            "off",
          );
          measure(
            "the list reads after Cancel",
            await listReadsAfterCancel(save, reads),
            "1",
          );
        }
    const approve = saveNamed("Expenses, Approve and post");
    const refuse = saveNamed("Expenses, Refuse");
    for (const [outcome, answer, after] of outcomes) {
      const measure = state(`Expenses, Refuse after Approve, ${outcome}`);
      signInToken(SIGNED_IN);
      let now: Answer = lost;
      const sent = keptSaves(() => now);
      const reads = await openReal(approve);
      await sendAndFinish(approve);
      typeReason(screen.getByRole("dialog"));
      now = answer;
      await sendAndFinish(refuse);
      const [first, second] = sent;
      measure("the times it was sent", String(sent.length), "2");
      measure("the key of Refuse", keyBeside(second, first), "the same key");
      measure("its input", inputBeside(second, first), "another input");
      measure("the dialog", dialogState(), after);
      if (after === "closed") {
        measure("the saved message", savedMessage(), refuse.saved);
        continue;
      }
      for (const { send } of [approve, refuse])
        measure(`the ${send} button`, buttonState(send, true), "off");
      measure(
        "the list reads after Cancel",
        await listReadsAfterCancel(refuse, reads),
        "1",
      );
    }
    report("Something else is sent after no clear answer");

    // 4. A step beside the save fails. It says nothing about the first try.
    const failures: [
      name: string,
      answer: Answer,
      says: string,
      send: "on" | "off",
    ][] = [
      ["gets no answer", lost, SAME_BUTTON, "on"],
      ["gets a 503", notReady, SAME_BUTTON, "on"],
      ["is refused with a 401", signedOut, NOT_KNOWN, "off"],
      ["is refused with a plain 403", plain403, NOT_KNOWN, "off"],
      ["is refused for a reused key", reusedKey, NOT_KNOWN, "off"],
      [
        "is refused by the Ledger",
        refuses(422, "Not valid", "LEDGER_MONEY_INVALID"),
        NOT_KNOWN,
        "off",
      ],
    ];
    const checkStep = async (
      form: BillForm,
      step: "supplier" | "search",
      [how, answer, says, send]: (typeof failures)[number],
      noToken = false,
    ) => {
      const { save, call } = form;
      const measure = state(
        `${save.name}, the ${step === "supplier" ? "new supplier" : "search after BILL_REPEATED"} ${how}`,
      );
      const { server, reads, callsAfter } = await openAndLose(form);
      if (step === "supplier") typeSupplier();
      server.save = repeatedBill;
      server[step] = answer;
      if (noToken) signInToken("");
      await sendAndFinish(save);
      const calls =
        step === "supplier" ? "suppliers" : `${call}, repeated-bills`;
      measure(
        "the calls of the second press",
        callsAfter(),
        noToken ? "" : calls,
      );
      measure("the dialog", dialogState(), `open: ${says}`);
      measure(`the ${save.send} button`, buttonState(save.send, true), send);
      measure(
        "the list reads after Cancel",
        await listReadsAfterCancel(save, reads),
        "1",
      );
    };
    for (const failure of failures) {
      for (const form of withSupplier)
        await checkStep(form, "supplier", failure);
      for (const form of forms) await checkStep(form, "search", failure);
    }
    for (const form of withSupplier)
      await checkStep(
        form,
        "supplier",
        ["is never sent (no sign-in token)", lost, SAME_BUTTON, "on"],
        true,
      );
    report("A step beside the save that fails after no clear answer");
  });

  it("TEST-FE-2855 (UX-45, DL-281) a repeated bill is never silent: Record bill searches with the supplier of the request and shows the bill it found before anything is sent; when the server says BILL_REPEATED and the search finds nothing, each of the four bill forms shows the warning and the field to write why, and a press with a reason saves", async () => {
    signInToken(SIGNED_IN);
    const { state, report } = faultList();
    const ENGLISH = {
      cancel: "Cancel",
      repeat: "This bill looks entered already.",
      why: "Why send it again?",
      needed: "Write why you send this bill again.",
    };
    const KHMER: typeof ENGLISH = {
      cancel: "បោះបង់",
      repeat: "វិក្កយបត្រនេះហាក់ដូចជាបានបញ្ចូលរួចហើយ។",
      why: "ហេតុអ្វីផ្ញើម្តងទៀត?",
      needed: "សូមសរសេរមូលហេតុដែលអ្នកផ្ញើវិក្កយបត្រនេះម្តងទៀត។",
    };
    const REASON = "Bought twice";
    const recordBill = saveNamed("Expense requests, Record bill");
    const repeatedBill = refuses(
      422,
      "This bill looks entered already",
      "BILL_REPEATED",
    );

    /** Opens the form. The made-up server saves a bill with a reason, and answers `save` to one
     * without a reason. With `request`, the page reads that request through the real client. */
    const openForm = async (
      save: LedgerSave,
      server: {
        save: Answer;
        search: (supplier: string | null) => RepeatedBill[];
        request?: object;
      },
    ) => {
      const supplierOf = (path: string) =>
        new URL(path, "http://localhost").searchParams.get("supplier_id");
      const sent: SentSave[] = keptSaves((path) => {
        const body = sent.at(-1)?.body ?? "";
        if (path.includes("/ledger/repeated-bills"))
          return answers(200, { data: server.search(supplierOf(path)) });
        if (body === "")
          return answers(200, {
            data: path.endsWith("/expense-requests")
              ? [server.request]
              : server.request,
          });
        return body.includes('"repeat_reason":null') ? server.save : recorded;
      });
      await openReal(save, {
        form: () => Promise.resolve({ ...FORM }),
        bill: fakeBillApi({ repeated: billApi.repeated }),
        ...(server.request === undefined
          ? {}
          : { requests: spendingApi.requests, request: spendingApi.request }),
      });
      const saves = () => sent.filter((one) => one.body !== "");
      return {
        saves,
        /** The reason in the last save. */
        reason: () => {
          const last = saves().at(-1);
          if (last === undefined) return "nothing was sent";
          const { bill } = JSON.parse(last.body) as {
            bill: { repeat_reason: string | null };
          };
          return bill.repeat_reason ?? "none";
        },
        /** The supplier of each search, once. */
        suppliers: () =>
          [
            ...new Set(
              sent
                .filter((one) => one.path.includes("/ledger/repeated-bills"))
                .map((one) => supplierOf(one.path) ?? "none"),
            ),
          ].join(", "),
      };
    };
    const pressAndFinish = async (save: LedgerSave, words = ENGLISH) => {
      pressSend(save);
      await waitFor(() => {
        expect(
          buttonState(words.cancel, true),
          `${save.name}: the save does not end`,
        ).not.toBe("off");
      });
    };
    /** The warning of the open dialog, its records and its field. */
    const warningOf = (words: typeof ENGLISH) => {
      const dialog = within(screen.getByRole("dialog"));
      const notice = dialog.queryByText(words.repeat)?.closest(".ui-notice");
      const records = notice?.querySelector("ul");
      return {
        shown: shownText(notice !== null && notice !== undefined),
        records:
          records === null || records === undefined
            ? "no list"
            : [...records.querySelectorAll("li")]
                .map((line) => line.textContent)
                .join(", ") || "an empty list",
        field: dialog.queryByLabelText((label) => label.startsWith(words.why)),
      };
    };
    /** Presses until the bill is saved: no reason, again no reason, and then a reason. */
    const checkWarning = async (
      where: string,
      save: LedgerSave,
      { saves, reason }: Awaited<ReturnType<typeof openForm>>,
      right: { records: string; sends: string },
      words = ENGLISH,
    ) => {
      const measure = state(where);
      measure(
        "the warning before the press",
        warningOf(words).shown,
        "not shown",
      );
      await pressAndFinish(save, words);
      const first = warningOf(words);
      measure("the warning", first.shown, "shown");
      measure("the records in the warning", first.records, right.records);
      measure(
        "the field to write why",
        shownText(first.field !== null),
        "shown",
      );
      measure("the dialog", dialogState(), "open");
      measure(`the ${save.send} button`, buttonState(save.send, true), "on");
      await pressAndFinish(save, words);
      measure(
        "the dialog after a press with no reason",
        dialogState(),
        `open: ${words.needed}`,
      );
      measure(
        "the times it was sent before a reason",
        String(saves().length),
        right.sends,
      );
      const { field } = warningOf(words);
      if (field !== null)
        fireEvent.change(field, { target: { value: REASON } });
      await pressAndFinish(save, words);
      measure("the reason that was sent", reason(), REASON);
      measure(
        "the dialog after a press with a reason",
        dialogState(),
        "closed",
      );
      measure(
        "the saved message",
        shownText(savedMessage() !== "not shown"),
        "shown",
      );
    };

    // 1. Record bill for a request with a supplier: only a search with that supplier finds the bill.
    const fromPage: LedgerSave = {
      ...recordBill,
      open: async () => {
        window.location.hash = "#/exreqs/ER270003";
        const dialog = await openFromHeader("Record bill");
        await addBillPhoto(dialog, "bring_bill");
        return dialog;
      },
    };
    for (const [place, save] of [
      ["from the list", recordBill],
      ["from the page of the request", fromPage],
    ] as const) {
      const where = `Record bill ${place}, the request has a supplier`;
      const opened = await openForm(save, {
        save: repeatedBill,
        search: (supplier) => (supplier === "sup-1" ? [SEEN] : []),
        request: detailOf("ER270003"),
      });
      await checkWarning(where, save, opened, {
        records:
          "EX270002 on 09/02/2027: Sok Hardware, $2.50 (same supplier and amount)",
        sends: "0",
      });
      state(where)("the supplier of the search", opened.suppliers(), "sup-1");
    }
    report("Record bill, the search for a repeated bill");

    // 2. The server says that the bill repeats one, and the search finds nothing.
    for (const save of [
      NEW_EXPENSE,
      saveNamed("Supplier bills, Add supplier bill"),
      saveNamed("Expense requests, New Expense report"),
      recordBill,
    ])
      for (const unclear of [false, true]) {
        const server = {
          save: unclear ? lost : repeatedBill,
          search: () => [],
        };
        const opened = await openForm(save, server);
        if (unclear) await pressAndFinish(save);
        server.save = repeatedBill;
        await checkWarning(
          `${save.name}, ${unclear ? "after a press with no clear answer" : "at the first press"}`,
          save,
          opened,
          { records: "no list", sends: unclear ? "3" : "2" },
        );
      }
    report("BILL_REPEATED, and the search finds nothing");

    // 3. The same in Khmer.
    {
      const save: LedgerSave = {
        ...recordBill,
        name: "Expense requests in Khmer, Record bill",
        language: "km",
        open: async () => {
          const dialog = await openFromRow("ER270003", "កត់ត្រាវិក្កយបត្រ");
          fireEvent.change(within(dialog).getByTestId("bill-bring_bill-file"), {
            target: { files: [billFile()] },
          });
          await within(dialog).findByRole("img", {
            name: "រូបថតវិក្កយបត្រ 1",
          });
          return dialog;
        },
        send: "កត់ត្រាវិក្កយបត្រ",
      };
      const opened = await openForm(save, {
        save: repeatedBill,
        search: () => [],
      });
      await checkWarning(
        save.name,
        save,
        opened,
        { records: "no list", sends: "2" },
        KHMER,
      );
    }
    report("BILL_REPEATED in Khmer, and the search finds nothing");

    // 4. A request with no supplier: the search names none, and the bill is saved.
    {
      const measure = state("Record bill, the request has no supplier");
      const opened = await openForm(recordBill, {
        save: recorded,
        search: () => [],
        request: {
          ...detailOf("ER270003"),
          supplier_id: null,
          supplier_name: null,
        },
      });
      await pressAndFinish(recordBill);
      measure("the supplier of the search", opened.suppliers(), "none");
      measure("the times it was sent", String(opened.saves().length), "1");
      measure("the dialog", dialogState(), "closed");
    }
    report("Record bill for a request with no supplier");
  });

  /** All parts of TEST-FE-2862 for one dialog. Each dialog has a test of its own, because the four
   * together take longer than one test may on a slow computer. */
  const checkChangedBill = async (dialogName: string) => {
    signInToken(SIGNED_IN);
    const { state, report } = faultList();
    const REASON = "Bought twice";
    const NEW_REASON = "Two orders on one day";
    const OTHER: RepeatedBill = { ...SEEN, id: "x-10", number: "EX270010" };
    const repeatedBill = refuses(
      422,
      "This bill looks entered already",
      "BILL_REPEATED",
    );

    /** A field that the search and the server compare. */
    interface Counted {
      name: string;
      label: RegExp;
      from: string;
      to: string;
      /** `from` typed another way: the same bill. */
      same?: string;
    }
    const amount = (label: RegExp): Counted => ({
      name: "another amount",
      label,
      from: "50",
      to: "51",
      same: "50.00",
    });
    // The server compares a bill number without its capitals and the spaces at its ends.
    const billNumber = (label: RegExp): Counted => ({
      name: "another bill number",
      label,
      from: "A-1182",
      to: "A-1183",
      same: " a-1182 ",
    });
    const day = (label: RegExp): Counted => ({
      name: "another day",
      label,
      from: "10/02/2027",
      to: "09/02/2027",
    });
    const supplier: Counted = {
      name: "another supplier",
      label: /^Supplier(?!'s)/,
      from: "Sok Hardware",
      to: "Kim Paint",
      same: "SOK hardware",
    };
    interface BillForm {
      save: LedgerSave;
      /** The name of its photo field. */
      photo: string;
      counted: [Counted, ...Counted[]];
      /** Fields that say nothing about which bill it is. */
      others: [name: string, label: RegExp, value: string][];
    }
    const allForms: BillForm[] = [
      {
        save: saveNamed("Expense requests, Record bill"),
        photo: "bring_bill",
        counted: [amount(/^Bill amount/), billNumber(/^Bill number/)],
        others: [],
      },
      {
        save: NEW_EXPENSE,
        photo: "record_expense",
        counted: [
          amount(/^Amount/),
          supplier,
          day(/^Date/),
          billNumber(/^Bill number/),
        ],
        others: [
          ["another account", /^Expense account/, "6050"],
          ["paid from another account", /^Paid from/, "1010"],
          ["pay later", /^Paid from/, "LATER"],
        ],
      },
      {
        save: saveNamed("Supplier bills, Add supplier bill"),
        photo: "supplier_bill",
        counted: [
          amount(/^Amount/),
          supplier,
          day(/^Bill date/),
          billNumber(/^Bill number/),
        ],
        others: [
          ["another account", /^Expense account/, "6050"],
          ["another due date", /^Due date/, "20/03/2027"],
        ],
      },
      {
        save: saveNamed("Expense requests, New Expense report"),
        photo: "urgent_report",
        counted: [
          amount(/^Amount/),
          {
            name: "another currency",
            label: /^Currency/,
            from: "USD",
            to: "KHR",
          },
          supplier,
          day(/^Date spent/),
          billNumber(/^Bill number/),
        ],
        others: [
          ["another account", /^Purpose/, "6010"],
          ["another Unit", /^Unit/, "unit-1"],
        ],
      },
    ];
    const forms = allForms.filter(({ save }) => save.name === dialogName);
    expect(forms, `the forms with the name ${dialogName}`).toHaveLength(1);

    const typeIn = (label: RegExp, value: string) => {
      fireEvent.change(
        within(screen.getByRole("dialog")).getByLabelText(label, {
          selector: "input, select",
        }),
        { target: { value } },
      );
    };
    const whyField = () => {
      const dialog = screen.queryByRole("dialog");
      return dialog === null
        ? null
        : within(dialog).queryByLabelText<HTMLTextAreaElement>(
            /^Why send it again/,
          );
    };
    const typeWhy = (value: string) => {
      const field = whyField();
      if (field !== null) fireEvent.change(field, { target: { value } });
    };
    const warningWith = (records: RepeatedBill[], reason: string) =>
      `records: ${records.map((one) => one.number ?? "—").join(" and ") || "none"}, reason: ${reason}`;
    /** "not shown", or the records of the warning and what its field holds. */
    const warning = (): string => {
      const notice = screen
        .queryByText("This bill looks entered already.")
        ?.closest(".ui-notice");
      if (notice === null || notice === undefined) return "not shown";
      const records = [...notice.querySelectorAll("li")].map((line) =>
        line.textContent.replace(/ on .*$/, ""),
      );
      const field = whyField();
      return `records: ${records.join(" and ") || "none"}, reason: ${field === null ? "no field" : field.value || "empty"}`;
    };
    const NO_REASON = "save with no reason";
    const saveWith = (reason: string) => `save with the reason ${reason}`;
    /** Reads the bill, and then types a due date where the form has one: the AI reads none, and a
     * save needs one. */
    const readAndTypeDue = async () => {
      const dialog = screen.getByRole("dialog");
      await readTheBill(dialog);
      await within(dialog).findByText(/^The AI read/);
      const due = within(dialog).queryByLabelText(/^Due date/, {
        selector: "input",
      });
      if (due !== null)
        fireEvent.change(due, { target: { value: "20/03/2027" } });
    };

    /** Opens the form with everything typed. The made-up server works like the real one: it
     * refuses a repeated bill with no reason, and saves it with any reason. */
    const openForm = async (
      { save, counted }: BillForm,
      askReading?: SpendingApi["bill"]["askReading"],
    ) => {
      const server: {
        repeats: RepeatedBill[];
        /** Its own check finds a repeated bill that the search does not find. */
        blind: boolean;
        /** What it answers to each save now, whatever is sent. */
        instead: Answer | null;
        search: Answer | null;
      } = { repeats: [], blind: false, instead: null, search: null };
      const reasonOf = (one: SentSave | undefined) =>
        one === undefined
          ? null
          : (JSON.parse(one.body) as { bill: { repeat_reason: string | null } })
              .bill.repeat_reason;
      const sent: SentSave[] = keptSaves((path) => {
        if (path.includes("/ledger/repeated-bills"))
          return server.search ?? answers(200, { data: server.repeats });
        if (server.instead !== null) return server.instead;
        const repeated = server.blind || server.repeats.length > 0;
        return repeated && reasonOf(sent.at(-1)) === null
          ? repeatedBill
          : recorded;
      });
      const reads = await openReal(save, {
        form: () =>
          Promise.resolve({
            ...FORM,
            suppliers: [...FORM.suppliers, { id: "sup-2", name: "Kim Paint" }],
          }),
        bill: fakeBillApi({
          repeated: billApi.repeated,
          ...(askReading === undefined ? {} : { askReading }),
        }),
      });
      for (const field of counted) typeIn(field.label, field.from);
      let told = 0;
      /** The calls since the last time, in their order. */
      const calls = () => {
        const now = sent.slice(told).map((one) => {
          if (one.body === "") return "search";
          const reason = reasonOf(one);
          return reason === null ? NO_REASON : saveWith(reason);
        });
        told = sent.length;
        return now.join(", ") || "none";
      };
      return {
        server,
        reads,
        calls,
        saves: () => sent.filter((one) => one.body !== ""),
        /** Presses the send button of a dialog that is still open, and gives the calls. */
        press: async () => {
          if (dialogState() !== "closed") await sendAndFinish(save);
          return calls();
        },
      };
    };
    type Measure = ReturnType<typeof state>;
    /** Opens the form, gets the warning and types a reason. */
    const openWarned = async (
      measure: Measure,
      form: BillForm,
      first: RepeatedBill[] = [SEEN],
      askReading?: SpendingApi["bill"]["askReading"],
    ) => {
      const opened = await openForm(form, askReading);
      opened.server.repeats = first;
      measure("the calls of the first press", await opened.press(), "search");
      measure("the first warning", warning(), warningWith(first, "empty"));
      typeWhy(REASON);
      return opened;
    };
    const savedAtLast = (measure: Measure) => {
      measure("the dialog at the end", dialogState(), "closed");
      measure(
        "the saved message",
        shownText(savedMessage() !== "not shown"),
        "shown",
      );
    };

    // 1. The warning right after a change, and after the change back. Nothing is pressed yet.
    for (const form of forms)
      for (const field of form.counted) {
        const measure = state(`${form.save.name}, ${field.name}`);
        const { press } = await openWarned(measure, form);
        typeIn(field.label, field.to);
        measure("the warning after the change", warning(), "not shown");
        typeIn(field.label, field.from);
        measure(
          "the warning after the change back",
          warning(),
          warningWith([SEEN], REASON),
        );
        measure(
          "the calls of the press after the change back",
          await press(),
          saveWith(REASON),
        );
        savedAtLast(measure);
      }
    report("The warning after a change of the bill");

    // 2. What is no change of the bill keeps the warning and the reason.
    for (const form of forms) {
      const kept: [name: string, change: () => Promise<void> | void][] = [
        ...form.counted.flatMap(({ name, label, same }): typeof kept =>
          same === undefined
            ? []
            : [
                [
                  `${name.replace("another", "the same")} typed another way`,
                  () => {
                    typeIn(label, same);
                  },
                ],
              ],
        ),
        ...form.others.map(([name, label, value]): (typeof kept)[number] => [
          name,
          () => {
            typeIn(label, value);
          },
        ]),
        [
          "a second photo",
          () => addBillPhoto(screen.getByRole("dialog"), form.photo, 2),
        ],
      ];
      for (const [name, change] of kept) {
        const measure = state(`${form.save.name}, ${name}`);
        const { press } = await openWarned(measure, form);
        await change();
        measure("the warning", warning(), warningWith([SEEN], REASON));
        measure("the calls of the next press", await press(), saveWith(REASON));
        savedAtLast(measure);
      }
    }
    report("No change of the bill");

    // 3. The next press checks the changed bill: at once, and after a press with no clear answer,
    // which makes no first search.
    interface Outcome {
      name: string;
      /** The records of the first warning. */
      first: RepeatedBill[];
      /** The records that the changed bill repeats. */
      repeats: RepeatedBill[];
      blind: boolean;
      /** The typed reason is still in the field. */
      kept: boolean;
    }
    const outcome = (
      name: string,
      repeats: RepeatedBill[],
      extra: Partial<Outcome> = {},
    ): Outcome => ({
      name,
      first: [SEEN],
      repeats,
      blind: false,
      kept: false,
      ...extra,
    });
    const outcomes = [
      outcome("it repeats another record", [OTHER]),
      outcome("it repeats only the same record", [SEEN], { kept: true }),
      outcome("it repeats nothing", []),
      outcome("it repeats the same record and another one", [OTHER, SEEN]),
      outcome("it repeats one of the two records already shown", [SEEN], {
        first: [OTHER, SEEN],
        kept: true,
      }),
      outcome("only the server's own check finds a repeated bill", [], {
        blind: true,
      }),
    ];
    const checkChange = async (
      form: BillForm,
      field: Counted,
      { name, first, repeats, blind, kept }: Outcome,
      unclear: boolean,
    ) => {
      const { save } = form;
      const measure = state(
        `${save.name}, ${field.name}${unclear ? " after no clear answer" : ""}, ${name}`,
      );
      const { server, press, saves } = await openWarned(measure, form, first);
      if (unclear) {
        server.instead = lost;
        measure(
          "the calls of the press with no clear answer",
          await press(),
          saveWith(REASON),
        );
        measure(
          "the dialog after no clear answer",
          dialogState(),
          `open: ${SAME_BUTTON}`,
        );
        server.instead = null;
      }
      typeIn(field.label, field.to);
      Object.assign(server, { repeats, blind });
      const found = repeats.length > 0;
      const right = unclear
        ? [NO_REASON, ...(found || blind ? ["search"] : [])]
        : [
            "search",
            ...(found ? [] : [NO_REASON]),
            ...(blind ? ["search"] : []),
          ];
      measure("the calls of the next press", await press(), right.join(", "));
      if (found || blind) {
        measure(
          "the warning after that press",
          warning(),
          warningWith(repeats, kept ? REASON : "empty"),
        );
        measure("the dialog after that press", dialogState(), "open");
        // A bill that is saved by now has no more presses.
        if (dialogState() === "closed") return;
        measure(`the ${save.send} button`, buttonState(save.send, true), "on");
        if (!kept) typeWhy(NEW_REASON);
        measure(
          "the calls of the press with a reason",
          await press(),
          saveWith(kept ? REASON : NEW_REASON),
        );
      }
      savedAtLast(measure);
      measure(
        "a save with another key",
        shownText(
          saves().some((one) => keyBeside(one, saves()[0]) !== "the same key"),
        ),
        "not shown",
      );
    };
    for (const unclear of [false, true]) {
      // These are checked for each field, and the others only for the amount.
      const eachField = outcomes.slice(0, unclear ? 1 : 3);
      for (const form of forms)
        for (const field of form.counted)
          for (const one of field === form.counted[0] ? outcomes : eachField)
            await checkChange(form, field, one, unclear);
      report(
        unclear
          ? "The press after a change, after no clear answer"
          : "The press after a change",
      );
    }

    // 4. No clear answer: the first try was saved, or the bill is not changed.
    for (const form of forms) {
      const { save, counted } = form;
      {
        const [field] = counted;
        const measure = state(
          `${save.name}, ${field.name} after no clear answer, the first try was saved`,
        );
        const { server, press } = await openWarned(measure, form);
        server.instead = lost;
        await press();
        typeIn(field.label, field.to);
        server.instead = reusedKey;
        measure("the calls of the next press", await press(), NO_REASON);
        measure("the dialog", dialogState(), `open: ${EARLIER_SAVED}`);
        measure(`the ${save.send} button`, buttonState(save.send, true), "off");
      }
      const measure = state(
        `${save.name}, the same bill after no clear answer`,
      );
      const { server, press, saves } = await openWarned(measure, form);
      server.instead = lost;
      await press();
      server.instead = null;
      measure("the warning", warning(), warningWith([SEEN], REASON));
      measure("the calls of the next press", await press(), saveWith(REASON));
      const [first, second] = saves();
      measure("its key", keyBeside(second, first), "the same key");
      measure("its input", inputBeside(second, first), "the same input");
      savedAtLast(measure);
    }
    report(
      "After no clear answer, a first try that was saved or the same bill",
    );

    // 5. Read the bill fills the fields after the warning.
    const NOTHING_READ: BillRead = {
      supplier_id: null,
      supplier_name: null,
      supplier_read: null,
      bill_date: null,
      bill_number: null,
      currency: null,
      total_minor: null,
      items: [],
      account_code: null,
      account_name: null,
      account_name_km: null,
      account_reason: null,
      unit_id: null,
      unit_number: null,
    };
    const readings: [
      name: string,
      read: Partial<BillRead>,
      changed: boolean,
    ][] = [
      ["another amount", { currency: "USD", total_minor: 5_100 }, true],
      ["another bill number", { bill_number: "A-1183" }, true],
      [
        "the same amount and bill number",
        { currency: "USD", total_minor: 5_000, bill_number: "a-1182" },
        false,
      ],
    ];
    for (const form of forms)
      for (const [name, read, changed] of readings) {
        const measure = state(`${form.save.name}, Read the bill fills ${name}`);
        const { server, press } = await openWarned(measure, form, [SEEN], () =>
          Promise.resolve(reading("DONE", { ...NOTHING_READ, ...read })),
        );
        await readAndTypeDue();
        measure(
          "the warning after the reading",
          warning(),
          changed ? "not shown" : warningWith([SEEN], REASON),
        );
        if (changed) server.repeats = [OTHER];
        measure(
          "the calls of the next press",
          await press(),
          changed ? "search" : saveWith(REASON),
        );
        measure(
          "the warning after that press",
          warning(),
          changed ? warningWith([OTHER], "empty") : "not shown",
        );
      }
    report("Read the bill after the warning");

    // 6. The bill is changed while a press runs, and the answer is that the old bill repeats one:
    // the dialog says that this was not saved, and shows no warning about the old bill. The same
    // bill typed another way is no change, so its warning shows.
    interface Meanwhile {
      name: string;
      /** The call that runs when the bill is changed. */
      held: "search" | "save";
      /** An earlier press got no clear answer, so this one makes no first search. */
      unclear: boolean;
      how: "typed" | "read" | "the same bill";
    }
    const searchRuns: Meanwhile = {
      name: "another amount while the search runs",
      held: "search",
      unclear: false,
      how: "typed",
    };
    const saveRuns: Meanwhile = {
      ...searchRuns,
      name: "another amount while the save runs",
      held: "save",
    };
    const saveRunsAgain: Meanwhile = {
      ...saveRuns,
      name: "another amount while the save runs after no clear answer",
      unclear: true,
    };
    const meanwhile: Meanwhile[] = [
      searchRuns,
      saveRuns,
      saveRunsAgain,
      {
        ...searchRuns,
        name: "Read the bill fills another amount while the search runs",
        how: "read",
      },
      {
        ...searchRuns,
        name: "the same amount typed another way while the search runs",
        how: "the same bill",
      },
      {
        ...saveRuns,
        name: "the same amount typed another way while the save runs",
        how: "the same bill",
      },
    ];
    /** Opens the form, and changes the bill while a press runs that finds a repeated bill. */
    const changeMeanwhile = async (
      measure: Measure,
      form: BillForm,
      { held, unclear, how }: Meanwhile,
    ) => {
      const { save, counted } = form;
      const [field] = counted;
      const opened = await openForm(form, () =>
        Promise.resolve(
          reading("DONE", {
            ...NOTHING_READ,
            currency: "USD",
            total_minor: 5_100,
          }),
        ),
      );
      const { server, calls, press } = opened;
      if (unclear) {
        server.instead = lost;
        measure(
          "the calls of the press with no clear answer",
          await press(),
          `search, ${NO_REASON}`,
        );
        measure(
          "the dialog after no clear answer",
          dialogState(),
          `open: ${SAME_BUTTON}`,
        );
      }
      const part = held === "search" ? "search" : "instead";
      const answer =
        held === "search" ? answers(200, { data: [SEEN] }) : repeatedBill;
      const running: (() => void)[] = [];
      server[part] = () =>
        new Promise<Response>((resolve, reject) => {
          running.push(() => {
            answer().then(resolve, reject);
          });
        });
      pressSend(save);
      await waitFor(() => {
        expect(running, `${save.name}: no ${held} is sent`).toHaveLength(1);
      });
      if (how === "read") await readAndTypeDue();
      else
        typeIn(
          field.label,
          how === "typed" ? field.to : (field.same ?? field.from),
        );
      // The search after the refusal of the save finds the record too.
      server[part] = null;
      server.repeats = [SEEN];
      for (const finish of running) finish();
      await waitFor(() => {
        expect(
          buttonState("Cancel", true),
          `${save.name}: the ${held} does not end`,
        ).not.toBe("off");
      });
      const changed = how !== "the same bill";
      measure(
        "the calls of the press",
        calls(),
        [
          ...(unclear ? [] : ["search"]),
          ...(held === "save" ? [NO_REASON, "search"] : []),
        ].join(", "),
      );
      measure(
        "the warning about the old bill",
        warning(),
        changed ? "not shown" : warningWith([SEEN], "empty"),
      );
      measure(
        "the dialog after a press about the old bill",
        dialogState(),
        changed ? `open: ${NOT_SAVED}` : "open",
      );
      measure(`the ${save.send} button`, buttonState(save.send, true), "on");
      return { ...opened, changed };
    };
    for (const form of forms)
      for (const one of meanwhile) {
        const measure = state(`${form.save.name}, ${one.name}`);
        const { server, press, saves, changed } = await changeMeanwhile(
          measure,
          form,
          one,
        );
        if (changed) {
          server.repeats = [OTHER];
          measure(
            "the calls of the next press",
            await press(),
            one.unclear ? `${NO_REASON}, search` : "search",
          );
          measure(
            "the warning after the next press",
            warning(),
            warningWith([OTHER], "empty"),
          );
          measure("the dialog after the next press", dialogState(), "open");
        }
        typeWhy(NEW_REASON);
        measure(
          "the calls of the press with a reason",
          await press(),
          saveWith(NEW_REASON),
        );
        savedAtLast(measure);
        measure(
          "a save with another key",
          shownText(
            saves().some(
              (sent) => keyBeside(sent, saves()[0]) !== "the same key",
            ),
          ),
          "not shown",
        );
      }
    // Cancel reads the list again only after a press with no clear answer.
    for (const form of forms)
      for (const one of [searchRuns, saveRuns, saveRunsAgain]) {
        const measure = state(`${form.save.name}, ${one.name}, then Cancel`);
        const { reads } = await changeMeanwhile(measure, form, one);
        measure(
          "the reads of the list after Cancel",
          await listReadsAfterCancel(form.save, reads),
          one.unclear ? "1" : "0",
        );
        measure("the dialog after Cancel", dialogState(), "closed");
      }
    report("A change while a press runs");
  };

  it("TEST-FE-2862 (UX-45, DL-281, DL-397) Record bill: the warning about a repeated bill and its reason count only for the bill they were shown for; when the amount or the bill number changes, by hand or by Read the bill, the warning goes away, and the next press checks the changed bill and never sends the old reason for another record, also after no clear answer; the same bill typed another way and a second photo keep the warning and the reason; when the bill changes while a press runs and the old bill repeats one, the dialog says that this was not saved", async () => {
    await checkChangedBill("Expense requests, Record bill");
  });

  it("TEST-FE-2862 (UX-45, DL-281, DL-397) Record a bill: the warning about a repeated bill and its reason count only for the bill they were shown for; when the amount, the supplier, the day or the bill number changes, by hand or by Read the bill, the warning goes away, and the next press checks the changed bill and never sends the old reason for another record, also after no clear answer; the same bill typed another way and the other fields keep the warning and the reason; when the bill changes while a press runs and the old bill repeats one, the dialog says that this was not saved", async () => {
    await checkChangedBill("Expenses, Record a bill");
  });

  it("TEST-FE-2862 (UX-45, DL-281, DL-397) Add supplier bill: the warning about a repeated bill and its reason count only for the bill they were shown for; when the amount, the supplier, the day or the bill number changes, by hand or by Read the bill, the warning goes away, and the next press checks the changed bill and never sends the old reason for another record, also after no clear answer; the same bill typed another way and the other fields keep the warning and the reason; when the bill changes while a press runs and the old bill repeats one, the dialog says that this was not saved", async () => {
    await checkChangedBill("Supplier bills, Add supplier bill");
  });

  it("TEST-FE-2862 (UX-45, DL-281, DL-397) New Expense report: the warning about a repeated bill and its reason count only for the bill they were shown for; when the amount, the currency, the supplier, the day or the bill number changes, by hand or by Read the bill, the warning goes away, and the next press checks the changed bill and never sends the old reason for another record, also after no clear answer; the same bill typed another way and the other fields keep the warning and the reason; when the bill changes while a press runs and the old bill repeats one, the dialog says that this was not saved", async () => {
    await checkChangedBill("Expense requests, New Expense report");
  });
});

/* ---------- T48, UX-45: Supplier bills shows the bills that wait for the Owner ---------- */

/** A supplier bill above the Expense limit, typed by the Accountant: it waits for the Owner. */
const WAITING_BILL = hold({
  id: "h-11",
  account_code: "6050",
  account_name: "Repairs and maintenance",
  account_name_km: "ការជួសជុល និងថែទាំ",
  paid_from_code: null,
  paid_from_name: null,
  supplier_name: "Lift Care Co.",
  bill_number: "LC-0931",
  due_date: "2027-03-12",
});
/** An older one, typed on Expenses as Pay later: it has no due date yet. */
const OLDER_WAITING = hold({
  id: "h-12",
  expense_date: "2027-02-01",
  created_at: "2027-02-01T10:00:00+07:00",
  paid_from_code: null,
  paid_from_name: null,
  supplier_name: "Borey Electric",
  bill_number: "BE-0044",
});
/** Not on Supplier bills: one paid at once, one the Owner refused and one the Owner approved. */
const NOT_WAITING_BILLS: ExpenseHold[] = [
  hold({ id: "h-13", bill_number: "PN-0501" }),
  hold({
    id: "h-14",
    paid_from_code: null,
    paid_from_name: null,
    bill_number: "RF-0502",
    status: "REFUSED",
    decision_note: "Too dear, ask again",
    decided_at: "2027-02-09T15:00:00+07:00",
    decided_by_name: "Sok Chenda",
  }),
  hold({
    id: "h-15",
    paid_from_code: null,
    paid_from_name: null,
    bill_number: "AP-0503",
    status: "APPROVED",
    expense_number: "EX270003",
  }),
];
/** The numbers by which a row of the list is known. */
const ROW_NUMBERS = [
  ...[WAITING_BILL, OLDER_WAITING, ...NOT_WAITING_BILLS].map(
    (item) => item.bill_number ?? "",
  ),
  ...BILLS.map((bill) => bill.bill_number),
];

const BILL_WORDS = {
  en: {
    choices: ["Still to pay", "Overdue", "Paid"],
    mark: "Waiting for the Owner",
    none: "No supplier bills here.",
    typed: "Typed by Chan Sophea, 09/02/2027 09:12",
    account: "Repairs and maintenance",
  },
  km: {
    choices: ["នៅត្រូវបង់", "យឺត", "បានបង់"],
    mark: "រង់ចាំម្ចាស់",
    none: "គ្មានវិក្កយបត្រអ្នកផ្គត់ផ្គង់នៅទីនេះទេ។",
    typed: "វាយដោយ Chan Sophea, 09/02/2027 09:12",
    account: "ការជួសជុល និងថែទាំ",
  },
} as const;

function billRows(): HTMLTableRowElement[] {
  return [...document.querySelectorAll<HTMLTableRowElement>("tbody tr")];
}

/** The rows of the list from the top, each by its number. */
function billRowNumbers(): string {
  return (
    billRows()
      .map(
        (row) =>
          ROW_NUMBERS.find((number) => row.textContent.includes(number)) ??
          "another row",
      )
      .join(", ") || "no rows"
  );
}

function waitingRow(item: ExpenseHold = WAITING_BILL) {
  return billRows().find((row) =>
    row.textContent.includes(item.bill_number ?? ""),
  );
}

function waitingShown(item?: ExpenseHold): string {
  return shownText(waitingRow(item) !== undefined);
}

/** What the line with the mark says beside it, outside the table: how many bills wait. */
function waitingLine(mark: string): string {
  const chip = [...document.querySelectorAll(".ui-chip")].find(
    (item) => item.closest("tr") === null && item.textContent.includes(mark),
  );
  if (chip === undefined) return "not shown";
  const line = chip.closest("p, div")?.textContent ?? "";
  return line.replace(mark, "").trim() || "no number";
}

describe("Supplier bills shows the bills that wait for the Owner (UX-45)", () => {
  it("TEST-FE-2866 (UX-45) Supplier bills: a bill to pay later that waits for the Owner is at the top of Still to pay, with no Pay and no Decide; Overdue and Paid say how many wait; the cards and the count do not hold it; one that is paid at once, refused or approved does not show; and No supplier bills here never shows while a bill waits", async () => {
    const { state, report } = faultList();
    const open = async (
      language: "en" | "km",
      bills: SupplierBill[],
      holds: ExpenseHold[],
    ) => {
      cleanup();
      show(
        "bills",
        fakeApi({
          bills: vi.fn(() => Promise.resolve(bills)),
          expenseHolds: vi.fn(() => Promise.resolve(holds)),
        }),
        // The Owner may decide, but not on this page.
        language === "en" ? OWNER : ACCOUNTANT,
        language,
      );
      await settled();
    };
    /** The three cards and the title of the open list with its count. */
    const totals = () =>
      [
        ...[...document.querySelectorAll(".ui-kpis button")].map(
          (card) => card.getAttribute("aria-label") ?? "",
        ),
        document.getElementById("sb-list")?.textContent ?? "no list",
      ].join(" / ");

    for (const language of ["en", "km"] as const) {
      const words = BILL_WORDS[language];
      const where = (what: string) =>
        `Supplier bills in ${language === "en" ? "English" : "Khmer"}, ${what}`;
      const [toPay] = words.choices;
      const totalsOf = () =>
        words.choices.map((choice) => {
          fireEvent.click(cardOf(choice));
          return totals();
        });

      // 1. Beside other bills: two that wait, and three records that are no waiting bill.
      await open(language, BILLS, []);
      const before = totalsOf();
      await open(language, BILLS, [
        WAITING_BILL,
        OLDER_WAITING,
        ...NOT_WAITING_BILLS,
      ]);
      {
        const measure = state(where("with two waiting bills and three bills"));
        const numbers = [
          "LC-0931, BE-0044, SB270001, SB270002",
          "SB270001",
          "SB270003",
        ];
        for (const [index, choice] of words.choices.entries()) {
          fireEvent.click(cardOf(choice));
          const first = index === 0;
          measure(
            `the waiting bill under ${choice}`,
            waitingShown(),
            shownText(first),
          );
          measure(
            `the rows under ${choice}`,
            billRowNumbers(),
            at(numbers, index),
          );
          measure(
            `the number of waiting bills above the list under ${choice}`,
            waitingLine(words.mark),
            first ? "not shown" : "2",
          );
          measure(
            `the cards and the list count under ${choice}`,
            totals(),
            at(before, index),
          );
        }

        // Its row: the same seven cells as a bill, and nothing to press.
        fireEvent.click(cardOf(toPay));
        const row = waitingRow();
        const cells = [...(row?.cells ?? [])].map((cell) =>
          cell.textContent.trim(),
        );
        const cell = (index: number) => cells[index] ?? "not shown";
        const holds = (index: number, parts: string[]) =>
          parts.filter((part) => cell(index).includes(part)).join(" / ") ||
          "not shown";
        const inNumber = ["—", "09/02/2027"];
        const inSupplier = [
          "Lift Care Co.",
          words.account,
          "LC-0931",
          words.typed,
        ];
        measure("the cells of the waiting row", String(cells.length), "7");
        measure("its No. cell", holds(0, inNumber), inNumber.join(" / "));
        measure(
          "its Supplier cell",
          holds(1, inSupplier),
          inSupplier.join(" / "),
        );
        measure("its Due date", cell(2), "12/03/2027");
        measure("its Amount", cell(3), "$240.00");
        measure("its Balance due", cell(4), "—");
        measure("its Status", cell(5), words.mark);
        measure("its last cell", cell(6), "");
        measure(
          "its buttons",
          [...(row?.querySelectorAll("button") ?? [])]
            .map((button) => button.textContent)
            .join(", ") || "none",
          "none",
        );
        measure(
          "the Due date of a waiting bill that has none",
          waitingRow(OLDER_WAITING)?.cells[2]?.textContent ?? "not shown",
          "—",
        );
      }

      // 2. No bill at all: with a waiting bill, and with records that are no waiting bill.
      for (const waits of [true, false]) {
        await open(language, [], waits ? [WAITING_BILL] : NOT_WAITING_BILLS);
        const measure = state(
          where(
            waits ? "with only a waiting bill" : "with no bill and none waits",
          ),
        );
        for (const choice of words.choices) {
          fireEvent.click(cardOf(choice));
          const first = choice === toPay;
          measure(
            `the waiting bill under ${choice}`,
            waitingShown(),
            shownText(waits && first),
          );
          measure(
            `the number of waiting bills above the list under ${choice}`,
            waitingLine(words.mark),
            waits && !first ? "1" : "not shown",
          );
          measure(
            `the sentence "${words.none}" under ${choice}`,
            shownText(screen.queryByText(words.none) !== null),
            shownText(!waits),
          );
        }
      }
    }
    report("The bills that wait for the Owner on Supplier bills");
  });

  it("TEST-FE-2868 (UX-45, UX-50) Supplier bills: while the waiting bills are read and when their read fails, each of the three choices says so, with Try again after a failure and never No supplier bills here, and Add supplier bill is off until they are read", async () => {
    const { state, report } = faultList();
    const { choices, none } = BILL_WORDS.en;
    const add = "Add supplier bill";

    for (const bills of [BILLS, []]) {
      const beside = `Supplier bills with ${String(bills.length)} bills`;
      const holds = failsOnce([WAITING_BILL]);
      cleanup();
      show(
        "bills",
        fakeApi({
          bills: vi.fn(() => Promise.resolve(bills)),
          expenseHolds: holds.read,
        }),
      );
      await settled();
      const checkChoices = (when: string, notice: string) => {
        const measure = state(`${beside}, ${when}`);
        for (const choice of choices) {
          fireEvent.click(cardOf(choice));
          measure(`the notice under ${choice}`, noticeOf(HOLDS_FAILED), notice);
          measure(
            `the sentence "${none}" under ${choice}`,
            shownText(screen.queryByText(none) !== null),
            "not shown",
          );
        }
        fireEvent.click(cardOf("Still to pay"));
        measure(
          "the bills under Still to pay",
          shownText(screen.queryByText("SB270001") !== null),
          shownText(bills.length > 0),
        );
        return measure;
      };

      const reading = checkChoices(
        "while the waiting bills are read",
        "Loading…",
      );
      reading(`the ${add} button`, buttonState(add), "off");

      await holds.fail();
      const failed = checkChoices(
        "after the read of the waiting bills failed",
        WITH_RETRY,
      );
      failed(`the ${add} button`, buttonState(add), "off");

      await retryRead(HOLDS_FAILED, /LC-0931/);
      const again = checkChoices("after Try again", "none");
      again("the waiting bill under Still to pay", waitingShown(), "shown");
      again(`the ${add} button`, buttonState(add), "on");
      again(
        "the reads of the waiting list",
        String(holds.read.mock.calls.length),
        "2",
      );
    }
    report("While the waiting bills are not read");

    // The bills and the waiting bills both fail: one press of Try again reads both.
    {
      const measure = state(
        "Supplier bills, both lists fail, after one Try again",
      );
      const bills = failsOnce(BILLS);
      const holds = failsOnce([WAITING_BILL]);
      cleanup();
      show("bills", fakeApi({ bills: bills.read, expenseHolds: holds.read }));
      await bills.fail();
      await holds.fail();
      await retryRead(LIST_FAILED, /SB270001/);
      await settled();
      measure(
        "the reads of the waiting list",
        String(holds.read.mock.calls.length),
        "2",
      );
      measure("the waiting bill", waitingShown(), "shown");
      measure("the notice", noticeOf(HOLDS_FAILED), "none");
      measure(`the ${add} button`, buttonState(add), "on");
    }
    report("Try again on the list of bills");
  });

  it("TEST-FE-2870 (UX-45, DL-373) Supplier bills: after a bill is sent to the Owner, and after Cancel with no clear answer, the waiting list is read once more and the new waiting bill shows; after Cancel the old waiting rows are gone while it is read; after a refusal nothing is read; and when the first bill of all is sent to the Owner, No supplier bills here never shows and Add supplier bill is off until the waiting list is read, also when that read fails", async () => {
    const { state, report } = faultList();
    const { choices, none } = BILL_WORDS.en;
    const add = "Add supplier bill";

    /**
     * Sends a bill above the limit. The first read of the waiting list after it stays open until
     * `answer` or `fail`; the reads after that one answer at once.
     */
    const send = async (
      bills: SupplierBill[],
      result: () => ReturnType<SpendingApi["recordExpense"]>,
      before: ExpenseHold[] = [OLDER_WAITING],
    ) => {
      let sent = false;
      let reads = 0;
      let finish: (how: "answer" | "fail") => void = () => undefined;
      const finished = new Promise<"answer" | "fail">((resolve) => {
        finish = resolve;
      });
      cleanup();
      show(
        "bills",
        fakeApi({
          bills: vi.fn(() => Promise.resolve(bills)),
          recordExpense: vi.fn(result),
          expenseHolds: async () => {
            if (!sent) return before;
            reads += 1;
            if (reads === 1 && (await finished) === "fail")
              throw new LedgerError(503, null);
            return [WAITING_BILL, ...before];
          },
        }),
      );
      const dialog = await saveNamed(
        "Supplier bills, Add supplier bill",
      ).open();
      fireEvent.change(within(dialog).getByLabelText(/^Amount/), {
        target: { value: "240" },
      });
      sent = true;
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Send to the Owner" }),
      );
      await waitFor(() => {
        expect(dialogState()).not.toBe("open");
      });
      await settled();
      return {
        reads: () => String(reads),
        answer: async () => {
          finish("answer");
          await settled();
        },
        fail: async () => {
          finish("fail");
          await settled();
        },
      };
    };
    const waiting = { id: "h-11", waiting: true };

    for (const bills of [BILLS, []]) {
      const beside = `Supplier bills with ${String(bills.length)} bills`;

      // 1. The bill is saved and waits for the Owner.
      {
        const measure = state(`${beside}, the bill is sent to the Owner`);
        const { reads, answer } = await send(bills, () =>
          Promise.resolve(waiting),
        );
        measure("the dialog", dialogState(), "closed");
        measure(
          "the saved message",
          savedMessage(),
          "Sent to the Owner. Nothing is in the books until the Owner approves.",
        );
        measure("the reads of the waiting list after the save", reads(), "1");
        await answer();
        measure("the new waiting bill", waitingShown(), "shown");
        measure("the old waiting bill", waitingShown(OLDER_WAITING), "shown");
      }

      // 2. No clear answer, and then Cancel.
      {
        const measure = state(`${beside}, no clear answer and then Cancel`);
        const { reads, answer } = await send(bills, () =>
          Promise.reject(new LedgerError()),
        );
        measure("the dialog", dialogState(), `open: ${SAME_BUTTON}`);
        measure(
          "the old waiting bill before Cancel",
          waitingShown(OLDER_WAITING),
          "shown",
        );
        measure("the reads of the waiting list before Cancel", reads(), "0");
        await pressIfThere("Cancel", true);
        measure("the dialog after Cancel", dialogState(), "closed");
        measure("the reads of the waiting list after Cancel", reads(), "1");
        measure(
          "the old waiting bill while the list is read",
          waitingShown(OLDER_WAITING),
          "not shown",
        );
        measure(
          `the sentence "${none}" while the list is read`,
          shownText(screen.queryByText(none) !== null),
          "not shown",
        );
        measure(
          `the ${add} button while the list is read`,
          buttonState(add),
          "off",
        );
        await answer();
        measure(
          "the new waiting bill when the list is read",
          waitingShown(),
          "shown",
        );
        measure(
          `the ${add} button when the list is read`,
          buttonState(add),
          "on",
        );
      }

      // 3. The server refuses the bill: nothing changed, so nothing is read.
      {
        const measure = state(`${beside}, a refusal (422) and then Cancel`);
        const { reads } = await send(bills, () =>
          Promise.reject(new LedgerError(422, "This month is closed")),
        );
        await pressIfThere("Cancel", true);
        measure("the dialog after Cancel", dialogState(), "closed");
        measure("the reads of the waiting list after Cancel", reads(), "0");
        measure(
          "the old waiting bill after Cancel",
          waitingShown(OLDER_WAITING),
          "shown",
        );
      }
    }
    report("The waiting list after a bill is sent");

    // 4. No bill and no waiting bill, then the first bill is saved and waits for the Owner.
    for (const how of ["answer", "fail"] as const) {
      const { reads, answer, fail } = await send(
        [],
        () => Promise.resolve(waiting),
        [],
      );
      /** The notice and the empty sentence under each choice, and the Add button. */
      const check = (when: string, notice: string, button: string) => {
        const measure = state(
          `Supplier bills with no bill and no waiting bill, a bill is sent to the Owner, ${when}`,
        );
        for (const choice of choices) {
          fireEvent.click(cardOf(choice));
          measure(
            `the sentence "${none}" under ${choice}`,
            shownText(screen.queryByText(none) !== null),
            "not shown",
          );
          measure(`the notice under ${choice}`, noticeOf(HOLDS_FAILED), notice);
        }
        fireEvent.click(cardOf("Still to pay"));
        measure(`the ${add} button`, buttonState(add), button);
        return measure;
      };
      const reading = check(
        how === "answer"
          ? "while the waiting list is read"
          : "while the waiting list is read, before that read fails",
        "Loading…",
        "off",
      );
      reading("the dialog", dialogState(), "closed");
      reading("the reads of the waiting list after the save", reads(), "1");
      if (how === "answer") await answer();
      else {
        await fail();
        check("after that read failed", WITH_RETRY, "off");
        await retryRead(HOLDS_FAILED, /LC-0931/);
      }
      const read = check(
        how === "answer"
          ? "when the waiting list is read"
          : "after that read failed and Try again",
        "none",
        "on",
      );
      read("the new waiting bill", waitingShown(), "shown");
    }
    report("The waiting list after the first bill is sent");
  });
});

describe("The wrong boxes of the Expense and Request dialogs (UX-46, T32)", () => {
  it("TEST-FE-2885 a refused Record a bill, Add supplier bill, New Expense report or New Expense request marks each wrong box aria-invalid, pointing to its red message, and the error summary lists them", async () => {
    const PHOTO_NEEDED =
      "Add a photo of the bill, or choose No bill and write why.";
    const ids = (box: Element) =>
      (box.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .filter((id) => id !== "");
    /** The words of a box's label, without "Required". */
    const nameOf = (box: Element): string => {
      const label =
        box instanceof HTMLInputElement ||
        box instanceof HTMLSelectElement ||
        box instanceof HTMLTextAreaElement
          ? box.labels?.[0]
          : undefined;
      if (label === undefined) return box.textContent.trim() || box.id;
      const copy = label.cloneNode(true) as Element;
      for (const extra of copy.querySelectorAll(".req")) extra.remove();
      return copy.textContent.replace(/\s+/g, " ").trim();
    };
    const tick = () =>
      act(async () => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      });
    const open = async (
      tab: SpendingTab,
      button: string,
      api: SpendingApi = fakeApi(),
      capabilities: ReadonlySet<string> = ACCOUNTANT,
    ) => {
      cleanup();
      render(
        <>
          <SpendingPage
            active
            actorId={ME}
            api={api}
            capabilities={capabilities}
            language="en"
            propertyId="prop-1"
            tab={tab}
          />
          <ErrorSummaries language="en" />
        </>,
      );
      await press(button);
      return screen.findByRole("dialog");
    };
    const type = (id: string, value: string) => {
      const box = document.getElementById(id);
      if (box === null) throw new Error(`the box ${id} is not on the page`);
      fireEvent.change(box, { target: { value } });
    };
    const refuse = async (dialog: HTMLElement, messages: readonly string[]) => {
      const send = dialog.querySelector<HTMLElement>('button[type="submit"]');
      if (send === null) throw new Error("the dialog has no submit button");
      fireEvent.click(send);
      // The set-up: the dialog shows the red messages of this case.
      for (const message of messages)
        expect(await within(dialog).findByText(message)).toBeInTheDocument();
      await tick();
    };
    /** One check for every case: each red message has a marked box that points to it, each
     * marked box points to a red message that is shown, and the boxes of the case are marked. */
    const check = (
      name: string,
      dialog: HTMLElement,
      boxes: readonly string[],
    ) => {
      const marked = [
        ...dialog.querySelectorAll<HTMLElement>('[aria-invalid="true"]'),
      ];
      for (const message of dialog.querySelectorAll<HTMLElement>(".ui-error")) {
        const text = message.textContent;
        // Answer 1 of director-answers-plan-2.md: "photo needed" has no box of its own and marks
        // nothing, so it is left out.
        if (text === PHOTO_NEEDED) continue;
        expect
          .soft(
            message.id !== "" &&
              marked.some((box) => ids(box).includes(message.id)),
            `${name}: the message "${text}" has no box marked aria-invalid that points to it`,
          )
          .toBe(true);
      }
      for (const box of marked)
        expect
          .soft(
            ids(box).some(
              (id) =>
                document.getElementById(id)?.classList.contains("ui-error") ===
                true,
            ),
            `${name}: the ${nameOf(box)} box is marked but no red message names it`,
          )
          .toBe(true);
      for (const id of boxes) {
        const box = document.getElementById(id);
        expect
          .soft(
            box?.getAttribute("aria-invalid"),
            `${name}: the ${box === null ? id : nameOf(box)} box (${id}) is not marked aria-invalid`,
          )
          .toBe("true");
      }
      const addPhoto = within(dialog).queryByRole("button", {
        name: "Add photo",
      });
      if (addPhoto !== null)
        expect
          .soft(
            addPhoto.getAttribute("aria-invalid"),
            `${name}: the Add photo button is marked, but "photo needed" marks nothing (answer 1)`,
          )
          .not.toBe("true");
    };

    // 1. Record a bill: no date, no amount, no supplier and no photo.
    let dialog = await open("expenses", "Record a bill");
    type("xp-day", "");
    await refuse(dialog, [
      "Type a date as dd/mm/yyyy, not after today.",
      "Type the amount, like 12.50 or 1,250.00.",
      "Type the supplier.",
      PHOTO_NEEDED,
    ]);
    check("Record a bill, nothing typed", dialog, [
      "xp-day",
      "xp-amount",
      "xp-sup",
    ]);

    // 2. The same with No bill and no reason.
    dialog = await open("expenses", "Record a bill");
    type("xp-day", "");
    fireEvent.click(within(dialog).getByRole("button", { name: "No bill" }));
    await refuse(dialog, [
      "Type the amount, like 12.50 or 1,250.00.",
      "Write why there is no bill.",
    ]);
    check("Record a bill, No bill without a reason", dialog, [
      "xp-day",
      "xp-amount",
      "xp-sup",
      "bill-record_expense-why",
    ]);

    // 3. The Owner, above the Expense limit, with no note.
    dialog = await open("expenses", "Record a bill", fakeApi(), OWNER);
    type("xp-amount", "240");
    type("xp-sup", "Sok Hardware");
    fireEvent.click(within(dialog).getByRole("button", { name: "No bill" }));
    type("bill-record_expense-why", "Made-up reason");
    await refuse(dialog, [
      "Write a short note. Your own expense above the Expense limit needs one.",
    ]);
    check("Record a bill by the Owner, above the limit", dialog, ["hx-note"]);

    // 4. Add supplier bill: the due day before the bill date, and no supplier.
    dialog = await open("bills", "Add supplier bill");
    type("xp-amount", "50");
    type("xp-due", "01/02/2027");
    await refuse(dialog, [
      "The due date must be on or after the bill date.",
      "Type the supplier.",
    ]);
    check("Add supplier bill, due before the bill date", dialog, [
      "xp-due",
      "xp-sup",
    ]);

    // 5. A repeated bill, pressed again with no reason.
    dialog = await open(
      "expenses",
      "Record a bill",
      fakeApi({
        bill: fakeBillApi({ repeated: vi.fn(() => Promise.resolve([SEEN])) }),
      }),
    );
    await typeExpense(dialog, "2.50");
    await refuse(dialog, ["This bill looks entered already."]);
    await refuse(dialog, ["Write why you send this bill again."]);
    check("Record a bill, sent again without a reason", dialog, [
      "bill-record_expense-again",
    ]);
    const again = document.getElementById("bill-record_expense-again");
    expect
      .soft(
        again === null ? [] : ids(again),
        "Record a bill, sent again without a reason: the Why send it again box does not point to its red message bill-record_expense-again-e",
      )
      .toContain("bill-record_expense-again-e");

    // 6. New Expense report: no date, no reason, no amount, and No bill without a reason. A long
    // form: the summary lists the 4 boxes in the form's order.
    dialog = await open("exreqs", "New Expense report");
    type("er-day", "");
    fireEvent.click(within(dialog).getByRole("button", { name: "No bill" }));
    await refuse(dialog, [
      "Write why there is no bill.",
      "Type a date as dd/mm/yyyy, not after today.",
      "Write why this is needed.",
      "Type the amount, like 12.50 or 1,250.00.",
    ]);
    const report = [
      "bill-urgent_report-why",
      "er-day",
      "er-why",
      "er-amount",
    ] as const;
    check("New Expense report, nothing typed", dialog, report);
    expect
      .soft(
        within(dialog).queryByText("Check these 4 boxes"),
        'New Expense report: the error summary "Check these 4 boxes" is not shown',
      )
      .not.toBeNull();
    const lines = [...dialog.querySelectorAll(".ui-errsum-line")].map(
      (line) => line.textContent,
    );
    expect
      .soft(
        lines.map((line) => line.split(":")[0]),
        "New Expense report: the error summary does not list the 4 wrong boxes in the form's order",
      )
      .toEqual(
        report.map((id) => {
          const box = document.getElementById(id);
          return box === null ? id : nameOf(box);
        }),
      );

    // 7. New Expense request: an expense account with an amount at the asset limit or above.
    dialog = await open("exreqs", "New Expense request");
    type("er-why", "Made-up reason");
    type("er-amount", "600");
    await refuse(dialog, [
      "For $500.00 or more, choose an asset account (business rule).",
    ]);
    check("New Expense request, an asset on an expense account", dialog, [
      "er-for",
    ]);
  });

  it("TEST-FE-2905 (UX-46, DL-407) an Expense request in riel reads whole riel and never more than was typed; an unclear amount is refused with the riel message at the box, and the message goes when the currency changes", async () => {
    const RIEL = "Type whole riel, more than 0, like 41,000.";
    const DOLLARS = "Type the amount, like 12.50 or 1,250.00.";
    const NOT_MARKED = "not marked";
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
    const set = (dialog: HTMLElement, label: string | RegExp, value: string) =>
      fireEvent.change(within(dialog).getByLabelText(label), {
        target: { value },
      });
    /** Opens a new request, types it and presses Send. */
    const sendRequest = async (currency: "USD" | "KHR", amount: string) => {
      cleanup();
      window.location.hash = "";
      const api = fakeApi();
      show("exreqs", api);
      await press("New Expense request");
      const dialog = await screen.findByRole("dialog");
      set(dialog, /Reason/, "Made-up reason");
      set(dialog, "Currency", currency);
      set(dialog, /^Amount/, amount);
      const box = within(dialog).getByLabelText(/^Amount/);
      fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
      await settled();
      return { api, dialog, box };
    };
    /** The red message that a marked box points to. */
    const messageOf = (box: HTMLElement): string =>
      box.getAttribute("aria-invalid") !== "true"
        ? NOT_MARKED
        : ((box.getAttribute("aria-describedby") ?? "")
            .split(/\s+/)
            .map((id) => document.getElementById(id))
            .find((element) => element?.classList.contains("ui-error") === true)
            ?.textContent ?? "marked, and points to no message");
    const words = (riel: readonly (number | null)[]) =>
      riel.length === 0
        ? "nothing sent"
        : `sent ${riel.map(String).join(", ")}`;

    for (const [typed, right] of forms) {
      const { api, box } = await sendRequest("KHR", typed);
      const where = `Expense request, riel "${typed}"`;
      const got = words(
        vi
          .mocked(api.submitRequest)
          .mock.calls.map(([, body]) => body.original_amount_minor),
      );
      const want = words(right === null ? [] : [right]);
      expect.soft(got, `${where}: ${got}, expected ${want}`).toBe(want);
      if (right !== null) continue;
      const message = messageOf(box);
      expect
        .soft(message, `${where}: the box is "${message}", expected "${RIEL}"`)
        .toBe(RIEL);
    }

    // The message of the old currency goes when the currency changes.
    for (const [from, typed, says, to] of [
      ["KHR", "12.50", RIEL, "USD"],
      ["USD", "12,5", DOLLARS, "KHR"],
    ] as const) {
      const { dialog, box } = await sendRequest(from, typed);
      const where = `Expense request, ${from} "${typed}"`;
      const before = messageOf(box);
      expect
        .soft(before, `${where}: the box is "${before}", expected "${says}"`)
        .toBe(says);
      set(dialog, "Currency", to);
      const after = messageOf(box);
      expect
        .soft(
          after,
          `${where}, then the currency is ${to}: the box is "${after}", expected "${NOT_MARKED}"`,
        )
        .toBe(NOT_MARKED);
    }
  });
});
