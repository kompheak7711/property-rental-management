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
import { READ, billFile, fakeBillApi, reading } from "../test/billFixtures";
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

import {
  type AssetRegister,
  type AssetsApi,
  assetsApi,
  type FixedAsset,
} from "./assetsClient";
import {
  billApi,
  type BillApi,
  type BillRead,
  type RepeatedBill,
} from "./billClient";
import { FixedAssetsPage } from "./FixedAssetsPage";
import {
  type ExpenseRow,
  type SpendingApi,
  spendingApi,
  type SpendingForm,
} from "./spendingClient";

afterEach(() => {
  cleanup();
});

const SOFA: FixedAsset = {
  id: "fa-1",
  asset_number: "FA260001",
  item: "Sofa, Unit 205",
  account_code: "1520",
  account_name: "Furniture and appliances in Units",
  account_name_km: null,
  unit_number: "U205",
  cost_cents: 60_000,
  bought_on: "2026-01-15",
  useful_life_years: 5,
  status: "IN_USE",
  monthly_cents: 1_000,
  depreciation_cents: 9_000,
  value_cents: 51_000,
  expense_number: "EX260004",
  request_number: "ER260002",
  expense_id: "x-1",
  from_opening: false,
  disposal: null,
};

const DATA: AssetRegister = {
  today: "2026-11-04",
  assets: [
    SOFA,
    {
      ...SOFA,
      id: "fa-2",
      asset_number: "FA260002",
      item: "Old fridge",
      status: "VOID",
      unit_number: null,
      request_number: null,
      expense_id: "x-9",
    },
  ],
  accumulated_cents: 9_000,
  asset_limit_cents: 50_000,
  years: { "1510": 20, "1520": 5, "1530": 3 },
  last_depreciation: { entry_date: "2026-10-31", entry_number: "JE261031" },
};

const FORM: SpendingForm = {
  today: "2026-11-04",
  expense_limit_cents: 10_000,
  asset_limit_cents: 50_000,
  report_days: 3,
  bill_days: 30,
  rate: null,
  accounts: [
    {
      code: "1520",
      name_en: "Furniture and appliances in Units",
      name_km: null,
      account_type: "ASSET",
    },
    {
      code: "1530",
      name_en: "Office equipment",
      name_km: null,
      account_type: "ASSET",
    },
    {
      code: "6050",
      name_en: "Repairs and maintenance",
      name_km: null,
      account_type: "EXPENSE",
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
  ],
  suppliers: [{ id: "sup-1", name: "Sok Hardware" }],
  units: [{ id: "unit-1", unit_number: "U205" }],
};

const LAPTOP: FixedAsset = {
  ...SOFA,
  id: "fa-3",
  asset_number: "FA260003",
  item: "Laptop",
  account_code: "1530",
  account_name: "Office equipment",
  unit_number: null,
  cost_cents: 90_000,
  bought_on: "2026-11-04",
  useful_life_years: 3,
  depreciation_cents: 0,
  value_cents: 90_000,
  expense_number: "EX260010",
  request_number: null,
  expense_id: "x-2",
  from_opening: false,
  disposal: null,
};

const EXPENSE = {
  id: "x-2",
  entry_number: "JE261104",
} as const;

function fakeAssets(extra: Partial<AssetsApi> = {}): AssetsApi {
  return {
    read: vi.fn(() => Promise.resolve(DATA)),
    changeLife: vi.fn(() => Promise.resolve()),
    dispose: vi.fn(() => Promise.resolve()),
    ...extra,
  };
}

function fakeSpending(extra: Partial<SpendingApi> = {}): SpendingApi {
  const unused = vi.fn(() => Promise.reject(new Error("not used")));
  return {
    form: vi.fn(() => Promise.resolve(FORM)),
    requests: unused,
    request: unused,
    expenses: vi.fn(() =>
      Promise.resolve([{ ...EXPENSE } as unknown as ExpenseRow]),
    ),
    bills: unused,
    addSupplier: vi.fn(() => Promise.resolve("sup-new")),
    submitRequest: unused,
    decide: unused,
    giveAdvance: unused,
    recordBill: unused,
    payBack: unused,
    voidRequest: unused,
    recordExpense: vi.fn(() => Promise.resolve({ id: "x-2", waiting: false })),
    expenseHolds: vi.fn(() => Promise.resolve([])),
    decideExpenseHold: vi.fn(() => Promise.resolve("x-2")),
    voidExpense: unused,
    payBill: unused,
    reverseBillPayment: unused,
    bill: fakeBillApi(),
    ...extra,
  };
}

function show(
  api: AssetsApi,
  spending: SpendingApi = fakeSpending(),
  capabilities: ReadonlySet<string> | null = null,
) {
  render(
    <FixedAssetsPage
      active
      api={api}
      capabilities={capabilities}
      language="en"
      propertyId="prop-1"
      spendingApi={spending}
    />,
  );
}

async function openDialog(): Promise<HTMLElement> {
  const add = await screen.findByRole("button", { name: "Add fixed asset" });
  await waitFor(() => {
    expect(add).toBeEnabled();
  });
  fireEvent.click(add);
  return screen.findByRole("dialog");
}

async function openDispose(name: string): Promise<HTMLElement> {
  fireEvent.click(
    await screen.findByRole("button", {
      name: `Sold or thrown away: ${name}`,
    }),
  );
  return screen.findByRole("dialog");
}

describe("Fixed assets", () => {
  it("TEST-FE-1199 shows the register with its totals and the 1590 check", async () => {
    show(fakeAssets());
    expect(await screen.findByText("Sofa, Unit 205")).toBeInTheDocument();
    expect(screen.queryByText("Old fridge")).not.toBeInTheDocument();
    expect(screen.getByText("5 years")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ER260002" })).toHaveAttribute(
      "href",
      "#/exreqs/ER260002",
    );
    expect(screen.getByText("Matches")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Accumulated depreciation matches account 1590: $90.00.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "JE261031" })).toHaveAttribute(
      "href",
      "#/journal/JE261031",
    );
    expect(screen.getByText(/October 2026/)).toBeInTheDocument();
    expect(screen.getAllByText("$510.00").length).toBeGreaterThan(0);
  });

  it("TEST-FE-1200 refuses an item below the Asset limit and adds one at or above it", async () => {
    const read = vi
      .fn<AssetsApi["read"]>()
      .mockResolvedValueOnce(DATA)
      .mockResolvedValue({ ...DATA, assets: [SOFA, LAPTOP] });
    const assets = fakeAssets({ read });
    const spending = fakeSpending();
    show(assets, spending);
    const dialog = await openDialog();
    fireEvent.change(within(dialog).getByLabelText(/^Item/), {
      target: { value: "Laptop" },
    });
    fireEvent.change(within(dialog).getByLabelText("Account"), {
      target: { value: "1530" },
    });
    expect(within(dialog).getByLabelText(/^Useful life/)).toHaveValue("3");
    fireEvent.change(within(dialog).getByLabelText(/^Cost/), {
      target: { value: "400" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save and post" }),
    );
    expect(
      await within(dialog).findByText(
        "Below $500.00: record it on Expenses instead.",
      ),
    ).toBeInTheDocument();
    expect(spending.recordExpense).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/^Cost/), {
      target: { value: "900" },
    });
    expect(
      within(dialog).getByText(
        "Depreciation: $25.00 each month, first on 31/12/2026.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "No bill" }));
    fireEvent.change(within(dialog).getByLabelText(/^Why is there no bill/), {
      target: { value: "Bought online, the bill comes by email" },
    });
    // DL-373: the Owner's own purchase above the Expense limit needs a note.
    fireEvent.change(within(dialog).getByLabelText(/^Your note/), {
      target: { value: "New laptop for the office" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save and post" }),
    );
    expect(
      await screen.findByText("Fixed asset FA260003 added. Entry JE261104."),
    ).toBeInTheDocument();
    expect(spending.recordExpense).toHaveBeenCalledWith(
      "prop-1",
      {
        expense_date: "2026-11-04",
        account_code: "1530",
        description: "Laptop",
        amount_cents: 90_000,
        paid_from_code: "1020",
        supplier_id: null,
        bill_number: null,
        due_date: null,
        unit_id: null,
        bill: {
          photo_ids: [],
          no_bill_reason: "Bought online, the bill comes by email",
          repeat_reason: null,
        },
        note: "New laptop for the office",
      },
      A_KEY,
    );
    expect(assets.changeLife).not.toHaveBeenCalled();
  });

  it("TEST-FE-1201 sets other years and a supplier bill when paid later", async () => {
    const read = vi
      .fn<AssetsApi["read"]>()
      .mockResolvedValueOnce(DATA)
      .mockResolvedValue({ ...DATA, assets: [SOFA, LAPTOP] });
    const assets = fakeAssets({ read });
    const spending = fakeSpending();
    show(assets, spending);
    const dialog = await openDialog();
    fireEvent.change(within(dialog).getByLabelText(/^Item/), {
      target: { value: "Laptop" },
    });
    fireEvent.change(within(dialog).getByLabelText("Account"), {
      target: { value: "1530" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Cost/), {
      target: { value: "900" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Useful life/), {
      target: { value: "4" },
    });
    fireEvent.change(within(dialog).getByLabelText("Paid from"), {
      target: { value: "LATER" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save and post" }),
    );
    expect(
      await within(dialog).findByText("Type the supplier."),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^Supplier/), {
      target: { value: "Sok Hardware" },
    });
    fireEvent.change(within(dialog).getByTestId("bill-supplier_bill-file"), {
      target: { files: [billFile()] },
    });
    await within(dialog).findByRole("img", { name: "Bill photo 1" });
    fireEvent.change(within(dialog).getByLabelText(/^Your note/), {
      target: { value: "Paid later to Sok Hardware" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save and post" }),
    );
    expect(
      await screen.findByText("Fixed asset FA260003 added. Entry JE261104."),
    ).toBeInTheDocument();
    expect(spending.recordExpense).toHaveBeenCalledWith(
      "prop-1",
      expect.objectContaining({
        paid_from_code: null,
        supplier_id: "sup-1",
        due_date: "2026-12-04",
      }),
      A_KEY,
    );
    expect(assets.changeLife).toHaveBeenCalledWith(
      "prop-1",
      "fa-3",
      4,
      "Years set when the item was added.",
    );
  });

  it("TEST-FE-1202 shows the register without Add to a reader who cannot record", async () => {
    show(fakeAssets(), fakeSpending(), new Set(["ledger.read"]));
    expect(await screen.findByText("Sofa, Unit 205")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add fixed asset" }),
    ).not.toBeInTheDocument();
  });

  it("TEST-FE-2697 (DL-373) the Manager's asset purchase above the Expense limit is sent to the Owner and is not in the register yet", async () => {
    const assets = fakeAssets();
    const spending = fakeSpending({
      recordExpense: vi.fn(() => Promise.resolve({ id: "h-1", waiting: true })),
    });
    show(
      assets,
      spending,
      new Set(["expenses.record", "ledger.read", "ledger.fixed_assets"]),
    );
    const dialog = await openDialog();
    fireEvent.change(within(dialog).getByLabelText(/^Item/), {
      target: { value: "Laptop" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Cost/), {
      target: { value: "900" },
    });
    expect(dialog).toHaveTextContent("This waits for the Owner.");
    fireEvent.click(within(dialog).getByRole("button", { name: "No bill" }));
    fireEvent.change(within(dialog).getByLabelText(/^Why is there no bill/), {
      target: { value: "Bought online, the bill comes by email" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send to the Owner" }),
    );
    expect(
      await screen.findByText(
        "Sent to the Owner. Nothing is in the books until the Owner approves.",
      ),
    ).toBeInTheDocument();
    expect(spending.recordExpense).toHaveBeenCalledWith(
      "prop-1",
      expect.objectContaining({ amount_cents: 90_000, note: null }),
      A_KEY,
    );
    expect(assets.changeLife).not.toHaveBeenCalled();
  });
});

describe("Fixed assets: sold or thrown away (DL-376)", () => {
  it("TEST-FE-2706 the Owner sells an item: money into an account, the gain shown and sent", async () => {
    const assets = fakeAssets();
    show(assets);
    const dialog = await openDispose("Sofa, Unit 205");
    expect(
      within(dialog).getByRole("button", { name: "Confirm: thrown away" }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Money went to")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/^Money received/), {
      target: { value: "600" },
    });
    expect(within(dialog).getByLabelText("Money went to")).toHaveValue("1010");
    // Value left $510.00, received $600.00.
    expect(
      within(dialog).getByText(/About \$90\.00 gain to 4120/),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Depreciation stops at the end of October 2026/),
    ).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm: sold" }),
    );
    expect(await within(dialog).findByText("Write why.")).toBeInTheDocument();
    expect(assets.dispose).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "Sold to the new tenant" },
    });
    fireEvent.change(within(dialog).getByLabelText("Money went to"), {
      target: { value: "1020" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm: sold" }),
    );
    expect(
      await screen.findByText("FA260001 is out of the books."),
    ).toBeInTheDocument();
    expect(assets.dispose).toHaveBeenCalledWith("prop-1", "fa-1", {
      disposed_on: "2026-11-04",
      received_cents: 60_000,
      received_into: "1020",
      reason: "Sold to the new tenant",
    });
  });

  it("TEST-FE-2707 thrown away is a loss with no account; a day before purchase is refused", async () => {
    const assets = fakeAssets();
    show(assets);
    const dialog = await openDispose("Sofa, Unit 205");
    expect(
      within(dialog).getByText(/About \$510\.00 loss to 4120/),
    ).toBeInTheDocument();
    fireEvent.change(
      within(dialog).getByLabelText(/^Date/, { selector: "input" }),
      { target: { value: "01/01/2026" } },
    );
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "Broken" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm: thrown away" }),
    );
    expect(
      await within(dialog).findByText(
        "Type a date between the day bought and today.",
      ),
    ).toBeInTheDocument();
    expect(assets.dispose).not.toHaveBeenCalled();
    fireEvent.change(
      within(dialog).getByLabelText(/^Date/, { selector: "input" }),
      { target: { value: "02/11/2026" } },
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm: thrown away" }),
    );
    await waitFor(() => {
      expect(assets.dispose).toHaveBeenCalledWith("prop-1", "fa-1", {
        disposed_on: "2026-11-02",
        received_cents: 0,
        received_into: null,
        reason: "Broken",
      });
    });
  });

  it("TEST-FE-2708 a sold item shows its day and money, leaves the totals, and only the Owner sees the button", async () => {
    const sold: FixedAsset = {
      ...LAPTOP,
      status: "DISPOSED",
      value_cents: 0,
      depreciation_cents: 0,
      from_opening: true,
      disposal: {
        disposed_on: "2026-10-15",
        received_cents: 20_000,
        gain_cents: -5_000,
        reason: "Sold",
      },
    };
    show(
      fakeAssets({
        read: () => Promise.resolve({ ...DATA, assets: [SOFA, sold] }),
      }),
    );
    expect(
      await screen.findByText("Sold on 15/10/2026 for $200.00"),
    ).toBeInTheDocument();
    expect(screen.getByText("From the opening balances")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Sold or thrown away: Laptop" }),
    ).toBeNull();
    // The total cost counts only the sofa still in use.
    expect(screen.getAllByText("$600.00").length).toBeGreaterThan(1);
    cleanup();
    show(
      fakeAssets(),
      fakeSpending(),
      new Set(["ledger.read", "expenses.record"]),
    );
    expect(await screen.findByText("Sofa, Unit 205")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Sold or thrown away/ }),
    ).toBeNull();
  });
});

/* ---------- DL-397: Add fixed asset sends a key ---------- */

const OPENER = "Add fixed asset";
/** The button that opens "Sold or thrown away" for the sofa. */
const SOFA_LEAVES = "Sold or thrown away: Sofa, Unit 205";
const THROWN_AWAY: FixedAsset = {
  ...SOFA,
  status: "DISPOSED",
  value_cents: 0,
  depreciation_cents: 0,
  disposal: {
    disposed_on: "2026-11-04",
    received_cents: 0,
    gain_cents: -51_000,
    reason: "Broken",
  },
};
const FORM_FAILED = "Some of this page could not be loaded. Try again.";
const REPEATED = "This bill looks entered already.";
const CLOSED_MONTH = "This could not be completed: This month is closed";

const recorded = answers(201, { data: { id: "x-2", waiting: false } });
const done = answers(200, { data: {} });
const noBills = answers(200, { data: [] });
/** The first try, as the search for a repeated bill finds it when it was saved. */
const firstTry = answers(200, {
  data: [
    {
      kind: "EXPENSE",
      id: "x-2",
      number: "EX260010",
      spent_on: "2026-11-04",
      amount_cents: 90_000,
      currency: "USD",
      original_amount_minor: null,
      supplier_name: null,
      why: "SAME_SUPPLIER_AMOUNT",
    },
  ],
});
const expenseList = answers(200, {
  data: [
    {
      id: "x-2",
      expense_number: "EX260010",
      expense_date: "2026-11-04",
      status: "POSTED",
      account_code: "1530",
      account_name: "Office equipment",
      description: "Laptop",
      amount_cents: 90_000,
      entry_number: "JE261104",
    },
  ],
});
/** The register with the new item, and the years that the server keeps for it. */
function registerWith(years: number, extra: Partial<AssetRegister> = {}) {
  return answers(200, {
    data: {
      ...DATA,
      assets: [SOFA, { ...LAPTOP, useful_life_years: years }],
      ...extra,
    },
  });
}

const monthClosed = refuses(
  422,
  "This month is closed",
  "LEDGER_MONEY_INVALID",
);
const conflict = refuses(409, "Changed meanwhile", "LEDGER_MONEY_CONFLICT");
const repeatedBill = refuses(
  422,
  "This bill looks entered already",
  "BILL_REPEATED",
);
/** The answers of the server that name nothing of the Ledger. */
const signedOut = refuses(401, "Sign in", "UNAUTHORIZED");
const plain403 = refuses(403, "Not permitted", "FORBIDDEN");
const notFound = refuses(404, "Not found", "NOT_FOUND");
const badBody = refuses(422, "Not the schema", "VALIDATION_ERROR");
const notReady = refuses(503, "Not available", "SERVICE_UNAVAILABLE");
/** The key is stored with another input. */
const reusedKey = refuses(409, "Already used", "IDEMPOTENCY_KEY_REUSED");

/** The register and the form after someone changed Business rules on the next day. */
const changedRegister = registerWith(3, {
  asset_limit_cents: 100_000,
  years: { "1510": 20, "1520": 7, "1530": 6 },
});
const changedForm = answers(200, {
  data: {
    ...FORM,
    today: "2026-11-05",
    expense_limit_cents: 100_000,
    bill_days: 15,
    suppliers: [...FORM.suppliers, { id: "sup-new", name: "New Hardware" }],
  },
});

/** What the made-up server answers to each call now. */
type Server = Record<
  | "save"
  | "supplier"
  | "search"
  | "years"
  | "dispose"
  | "register"
  | "expenses"
  | "form",
  Answer
>;

/** One way to fill Add fixed asset. */
interface AssetForm {
  name: string;
  capabilities: ReadonlySet<string> | null;
  /** What is typed after the fields that every form needs. */
  fill: (dialog: HTMLElement) => void;
  send: string;
  recorded: Answer;
  saved: string;
}

function type(dialog: HTMLElement, label: string | RegExp, value: string) {
  fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
}

function typeOwnerNote(dialog: HTMLElement) {
  type(dialog, /^Your note/, "New laptop for the office");
}

const PAID: AssetForm = {
  name: "Paid from the bank",
  capabilities: null,
  fill: typeOwnerNote,
  send: "Save and post",
  recorded,
  saved: "Fixed asset FA260003 added. Entry JE261104.",
};
const PAY_LATER: AssetForm = {
  ...PAID,
  name: "Pay later",
  fill: (dialog) => {
    typeOwnerNote(dialog);
    type(dialog, "Paid from", "LATER");
    type(dialog, /^Supplier/, "Sok Hardware");
  },
};
const NEW_SUPPLIER: AssetForm = {
  ...PAY_LATER,
  name: "Pay later, a new supplier",
  fill: (dialog) => {
    PAY_LATER.fill(dialog);
    type(dialog, /^Supplier/, "New Hardware");
  },
};
const FOR_THE_OWNER: AssetForm = {
  ...PAID,
  name: "Waits for the Owner",
  capabilities: new Set([
    "expenses.record",
    "ledger.read",
    "ledger.fixed_assets",
  ]),
  fill: () => undefined,
  send: "Send to the Owner",
  recorded: answers(201, { data: { id: "h-1", waiting: true } }),
  saved: "Sent to the Owner. Nothing is in the books until the Owner approves.",
};
const NO_YEARS_RIGHT: AssetForm = {
  ...PAID,
  name: "A person who may not set years",
  capabilities: new Set([
    "expenses.record",
    "expenses.approve_over_limit",
    "ledger.read",
  ]),
};

/** Lets every promise that can settle now do so, and draws the page again. */
function settled(): Promise<void> {
  return act(async () => {
    for (let round = 0; round < 3; round += 1)
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
  });
}

/** The first call gets `first`, and each later one gets `then`. */
function once(first: Answer, then: Answer): Answer {
  let used = false;
  return () => {
    if (used) return then();
    used = true;
    return first();
  };
}

/** Reads that stay open until `settle` gives them their answer. */
function heldReads() {
  let waiting: ((answer: Answer) => void)[] = [];
  let count = 0;
  return {
    answer: () => {
      count += 1;
      return new Promise<Response>((resolve, reject) => {
        waiting.push((answer) => {
          answer().then(resolve, reject);
        });
      });
    },
    count: () => String(count),
    settle: async (answer: Answer) => {
      for (const finish of waiting) finish(answer);
      waiting = [];
      await settled();
    },
  };
}

/** Shows the page with the real clients and a made-up server. */
function showAssets(
  capabilities: ReadonlySet<string> | null,
  first: Partial<Server> = {},
  bill: Partial<BillApi> = {},
) {
  const server: Server = {
    save: lost,
    supplier: answers(201, { data: { id: "sup-new" } }),
    search: noBills,
    years: done,
    dispose: done,
    register: answers(200, { data: DATA }),
    expenses: expenseList,
    form: answers(200, { data: FORM }),
    ...first,
  };
  let searches = 0;
  const sent = keptSaves(
    (path) => {
      if (path.endsWith("/ledger/suppliers")) return server.supplier;
      if (path.endsWith("/life")) return server.years;
      if (path.endsWith("/dispose")) return server.dispose;
      return server.save;
    },
    (path) => {
      if (path.includes("/ledger/repeated-bills")) {
        searches += 1;
        return server.search;
      }
      if (path.endsWith("/asset-register")) return server.register;
      if (path.endsWith("/expense-requests/form")) return server.form;
      return server.expenses;
    },
  );
  const spending: SpendingApi = {
    ...spendingApi,
    bill: fakeBillApi({ repeated: billApi.repeated, ...bill }),
  };
  const page = (active: boolean) => (
    <FixedAssetsPage
      active={active}
      api={assetsApi}
      capabilities={capabilities}
      language="en"
      propertyId="prop-1"
      spendingApi={spending}
    />
  );
  cleanup();
  const { rerender } = render(page(true));
  const to = (end: string) => sent.filter((one) => one.path.endsWith(end));
  return {
    server,
    /** How many times the app searched for a repeated bill. */
    searches: () => String(searches),
    saves: () => to("/ledger/expenses"),
    suppliers: () => to("/ledger/suppliers"),
    disposals: () => to("/dispose"),
    /** The years of each time that the years of the item were sent. */
    yearsSent: () =>
      to("/life")
        .map((one) => String((JSON.parse(one.body) as { years: number }).years))
        .join(", ") || "none",
    /** Leaves the page and comes back, which reads it again. */
    comeBack: () => {
      rerender(page(false));
      rerender(page(true));
    },
  };
}

async function openAndFill(form: AssetForm): Promise<void> {
  const dialog = await openDialog();
  type(dialog, /^Item/, "Laptop");
  type(dialog, "Account", "1530");
  type(dialog, /^Cost/, "900");
  fireEvent.click(within(dialog).getByRole("button", { name: "No bill" }));
  type(dialog, /^Why is there no bill/, "The bill comes by email");
  form.fill(dialog);
}

/** Shows the page and opens Add fixed asset with everything typed in. */
async function openAsset(form: AssetForm, years: string | null = null) {
  const opened = showAssets(form.capabilities);
  await openAndFill(form);
  if (years !== null) type(screen.getByRole("dialog"), /^Useful life/, years);
  return opened;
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
  const place = inDialog ? screen.queryByRole("dialog") : document.body;
  const button =
    place === null ? null : within(place).queryByRole("button", { name });
  if (button === null) return;
  fireEvent.click(button);
  await settled();
}

/** Presses the send button, and waits until nothing runs: Cancel is off only while a save runs. */
async function sendAndFinish(name: string): Promise<void> {
  await pressIfThere(name, true);
  await waitFor(() => {
    expect(buttonState("Cancel", true), "the save does not end").not.toBe(
      "off",
    );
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

function shownText(there: boolean): string {
  return there ? "shown" : "not shown";
}

/** Which register the page shows: only the new one has the laptop. */
function registerShown(): string {
  if (screen.queryByText("Laptop") !== null) return "the new one";
  return screen.queryByText("Sofa, Unit 205") === null ? "none" : "the old one";
}

function formNote(): string {
  return shownText(screen.queryByText(FORM_FAILED) !== null);
}

/** What is typed in "Sold or thrown away": the money, its account and the reason. */
function disposeFields(): string {
  const dialog = screen.queryByRole("dialog");
  if (dialog === null) return "no dialog";
  return [/^Money received/, /^Money went to/, /^Reason/]
    .map(
      (label) =>
        within(dialog).queryByLabelText<HTMLInputElement | HTMLSelectElement>(
          label,
        )?.value ?? "no field",
    )
    .join(", ");
}

/** The data of the page that a dialog shows when it opens. */
async function newDialogData(): Promise<string> {
  const dialog = within(await openDialog());
  const years = dialog.getByLabelText<HTMLInputElement>(/^Useful life/).value;
  const day = dialog.getByLabelText<HTMLInputElement>(/^Date bought/, {
    selector: "input",
  }).value;
  return `${years} years, bought ${day}`;
}

describe("The key of Add fixed asset (DL-397)", () => {
  beforeEach(() => {
    signIn();
    document.addEventListener("click", focusPressed, true);
  });

  afterEach(() => {
    document.removeEventListener("click", focusPressed, true);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("TEST-FE-2858 (UX-45, DL-397) Add fixed asset through the real client: the dialog sends one key; after no clear answer the second press makes no search for a repeated bill, sends the same key and the same input and is saved; a new dialog sends another key; after each other answer the dialog says what is true, and its button is on only where a press can help; when the server says BILL_REPEATED and the search finds nothing, the warning and its field show; a new supplier sends a key of its own, the same one after a lost answer", async () => {
    const { state, report } = faultList();

    // 1. No clear answer, the same button again, and then a new dialog on the same page.
    for (const form of [PAID, PAY_LATER, FOR_THE_OWNER])
      for (const [how, search] of [
        ["a search would find the first try", firstTry],
        ["a search would fail (401)", signedOut],
      ] as const) {
        const measure = state(`${form.name}, ${how}`);
        const { server, saves, searches } = await openAsset(form);
        await sendAndFinish(form.send);
        const [first] = saves();
        measure("the key of the first press", keyForm(first), "a UUID");
        measure(
          "the dialog after no clear answer",
          dialogState(),
          `open: ${SAME_BUTTON}`,
        );
        measure(
          "its button after no clear answer",
          buttonState(form.send, true),
          "on",
        );
        server.save = form.recorded;
        server.search = search;
        server.register = registerWith(3);
        await sendAndFinish(form.send);
        const [, second] = saves();
        measure("the times it was sent", String(saves().length), "2");
        measure(
          "the searches for a repeated bill in both presses",
          searches(),
          "1",
        );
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
        measure("the saved message", savedMessage(), form.saved);
        await pressIfThere("Cancel", true);
        server.search = noBills;
        const before = saves().length;
        await openAndFill(form);
        await sendAndFinish(form.send);
        measure(
          "the key of a new dialog",
          keyBeside(saves()[before], first),
          "another key",
        );
      }
    report("The same button again after no clear answer");

    // 2. What the dialog says after the last of its presses, and its button.
    const rows: [
      name: string,
      presses: Partial<Server>[],
      says: string,
      button: "on" | "off",
      sent: number,
    ][] = [
      [
        "refused at the first press (422)",
        [{ save: monthClosed }],
        CLOSED_MONTH,
        "on",
        1,
      ],
      [
        "signed out at the first press (401)",
        [{ save: signedOut }],
        NOT_SAVED,
        "on",
        1,
      ],
      [
        "no right at the first press (403)",
        [{ save: plain403 }],
        "You do not have permission to do this.",
        "on",
        1,
      ],
      [
        "a search that fails at the first press (503)",
        [{ search: notReady }],
        NOT_SAVED,
        "on",
        0,
      ],
      [
        "refused at both presses (422)",
        [{ save: monthClosed }, { save: monthClosed }],
        CLOSED_MONTH,
        "on",
        2,
      ],
      [
        "a reused key at the first press",
        [{ save: reusedKey }],
        EARLIER_SAVED,
        "off",
        1,
      ],
      ...(
        [
          ["a 422 of the Ledger", { save: monthClosed }, CLOSED_MONTH, "on"],
          [
            "a 403 of the Ledger",
            { save: refuses(403, "No right", "LEDGER_MONEY_REFUSED") },
            "You do not have permission to do this.",
            "on",
          ],
          ["a 401", { save: signedOut }, NOT_KNOWN, "off"],
          ["a plain 403", { save: plain403 }, NOT_KNOWN, "off"],
          ["a 404", { save: notFound }, NOT_KNOWN, "off"],
          ["a 422 for a bad body", { save: badBody }, NOT_KNOWN, "off"],
          ["a 503", { save: notReady }, SAME_BUTTON, "on"],
          ["no answer", { save: lost }, SAME_BUTTON, "on"],
          [
            "BILL_REPEATED and a search that gets a 401",
            { save: repeatedBill, search: signedOut },
            NOT_KNOWN,
            "off",
          ],
          [
            "BILL_REPEATED and a search that gets no answer",
            { save: repeatedBill, search: lost },
            SAME_BUTTON,
            "on",
          ],
        ] as const
      ).map(([name, press, says, button]): (typeof rows)[number] => [
        `no clear answer, then ${name}`,
        [{ save: lost }, press],
        says,
        button,
        2,
      ]),
    ];
    for (const [name, presses, says, button, sent] of rows) {
      const measure = state(name);
      const { server, saves } = await openAsset(PAID);
      for (const press of presses) {
        Object.assign(server, press);
        await sendAndFinish(PAID.send);
      }
      measure("the dialog", dialogState(), `open: ${says}`);
      measure("its button", buttonState(PAID.send, true), button);
      measure("the times it was sent", String(saves().length), String(sent));
      if (sent > 0)
        measure(
          "the key of the last press",
          keyBeside(saves()[sent - 1], saves()[0]),
          "the same key",
        );
      measure("the saved message", savedMessage(), "not shown");
    }
    report("Each answer to a press");

    // 3. The first try was stored, and the second press sends something else with its key.
    {
      const measure = state("Another cost after no clear answer");
      const { server, saves } = await openAsset(PAID);
      await sendAndFinish(PAID.send);
      type(screen.getByRole("dialog"), /^Cost/, "950");
      server.save = reusedKey;
      await sendAndFinish(PAID.send);
      const [first, second] = saves();
      measure("the input", inputBeside(second, first), "another input");
      measure("the key", keyBeside(second, first), "the same key");
      measure("the dialog", dialogState(), `open: ${EARLIER_SAVED}`);
      measure("its button", buttonState(PAID.send, true), "off");
      measure("the saved message", savedMessage(), "not shown");
    }
    report("A changed field after no clear answer");

    // 4. The server says that the bill repeats one, and the search finds nothing.
    for (const unclear of [false, true]) {
      const measure = state(
        unclear ? "At a press after no clear answer" : "At the first press",
      );
      const { server, saves } = await openAsset(PAID);
      if (unclear) await sendAndFinish(PAID.send);
      const before = saves().length;
      server.save = repeatedBill;
      await sendAndFinish(PAID.send);
      const dialog = within(screen.getByRole("dialog"));
      const notice = dialog.queryByText(REPEATED)?.closest(".ui-notice");
      measure(
        "the warning",
        shownText(notice !== null && notice !== undefined),
        "shown",
      );
      measure(
        "a list of records in the warning",
        shownText(notice?.querySelector("ul") instanceof HTMLElement),
        "not shown",
      );
      measure("the dialog", dialogState(), "open");
      measure("its button", buttonState(PAID.send, true), "on");
      await sendAndFinish(PAID.send);
      measure(
        "the dialog after a press with no reason",
        dialogState(),
        "open: Write why you send this bill again.",
      );
      const why = dialog.queryByLabelText(/^Why send it again/);
      measure("the field to write why", shownText(why !== null), "shown");
      if (why !== null)
        fireEvent.change(why, { target: { value: "Bought twice" } });
      server.save = recorded;
      server.register = registerWith(3);
      await sendAndFinish(PAID.send);
      const last = saves().at(-1);
      measure(
        "the times it was sent",
        String(saves().length),
        String(before + 3),
      );
      measure(
        "the key of the press with a reason",
        keyBeside(last, saves()[0]),
        "the same key",
      );
      measure(
        "the reason in that press",
        shownText(last?.body.includes("Bought twice") === true),
        "shown",
      );
      measure(
        "the dialog after a press with a reason",
        dialogState(),
        "closed",
      );
      measure("the saved message", savedMessage(), PAID.saved);
    }
    report("BILL_REPEATED, and the search finds nothing");

    // 5. T22f R1-03: a new supplier is a save of its own, before the expense.
    {
      const measure = state("A new supplier whose first answer is lost");
      const { server, saves, suppliers } = await openAsset(NEW_SUPPLIER);
      const added = server.supplier;
      server.supplier = lost;
      await sendAndFinish(NEW_SUPPLIER.send);
      measure("the dialog", dialogState(), `open: ${NOT_SAVED}`);
      measure("its button", buttonState(NEW_SUPPLIER.send, true), "on");
      measure("the times the item was sent", String(saves().length), "0");
      server.supplier = added;
      await sendAndFinish(NEW_SUPPLIER.send);
      server.save = recorded;
      server.register = registerWith(3);
      await sendAndFinish(NEW_SUPPLIER.send);
      const [first, second] = suppliers();
      const [item, again] = saves();
      measure("the key of the supplier", keyForm(first), "a UUID");
      measure(
        "the key of the supplier at the next press",
        keyBeside(second, first),
        "the same key",
      );
      measure(
        "the input of the supplier at the next press",
        inputBeside(second, first),
        "the same input",
      );
      measure(
        "the times the supplier was sent",
        String(suppliers().length),
        "2",
      );
      measure(
        "the key of the item beside the key of the supplier",
        keyBeside(item, first),
        "another key",
      );
      measure(
        "the key of the item at the next press",
        keyBeside(again, item),
        "the same key",
      );
      measure(
        "the new supplier in the item",
        shownText(item?.body.includes('"supplier_id":"sup-new"') === true),
        "shown",
      );
      measure("the dialog at the end", dialogState(), "closed");
    }
    for (const [how, answer, says, button] of [
      ["gets no answer", lost, SAME_BUTTON, "on"],
      ["gets a 503", notReady, SAME_BUTTON, "on"],
      ["is refused with a 401", signedOut, NOT_KNOWN, "off"],
      ["is refused for a reused key", reusedKey, NOT_KNOWN, "off"],
      ["is refused by the Ledger", monthClosed, NOT_KNOWN, "off"],
    ] as const) {
      const measure = state(
        `No clear answer, and then a new supplier that ${how}`,
      );
      const { server, saves } = await openAsset(PAY_LATER);
      await sendAndFinish(PAY_LATER.send);
      type(screen.getByRole("dialog"), /^Supplier/, "New Hardware");
      server.supplier = answer;
      await sendAndFinish(PAY_LATER.send);
      measure("the dialog", dialogState(), `open: ${says}`);
      measure("its button", buttonState(PAY_LATER.send, true), button);
      measure("the times the item was sent", String(saves().length), "1");
    }
    report("A new supplier");
  });

  it("TEST-FE-2860 (UX-42, UX-45, DL-397) Add fixed asset after a stored save and the page around it: a register or an expense list that cannot be read never says that the save failed; when other years could not be set the dialog stays open, and the next press adds no second item and sets only the years that are not set; a person who may not set years never sends them; Cancel after no clear answer takes the old register away and reads the page again; Add is off and the focus stays on the page while the register or the form is being read; a form that cannot be read is said, with Try again; a read of the page while the dialog is open never takes the dialog away and never changes what it sends; a failed read never closes the dialog Sold or thrown away, which never opens again by itself and leaves the focus on the page", async () => {
    const { state, report } = faultList();
    const failures: [name: string, answer: Answer][] = [
      ["no answer", lost],
      ["401", signedOut],
      ["403", plain403],
      ["409", conflict],
      ["503", notReady],
    ];

    // 1. The item is stored with the years of the rule, and a read after the save fails.
    for (const [how, answer] of failures)
      for (const [what, broken, message] of [
        ["the register", ["register"], "Fixed asset — added. Entry JE261104."],
        [
          "the expense list",
          ["expenses"],
          "Fixed asset FA260003 added. Entry —.",
        ],
        [
          "the register and the expense list",
          ["register", "expenses"],
          "Fixed asset — added. Entry —.",
        ],
      ] as const) {
        const measure = state(`${what} could not be read (${how})`);
        const { server, saves, yearsSent } = await openAsset(PAID);
        server.save = recorded;
        server.register = registerWith(3);
        for (const part of broken) server[part] = once(answer, server[part]);
        await sendAndFinish(PAID.send);
        measure("the dialog", dialogState(), "closed");
        measure("the saved message", savedMessage(), `${message} ${UNREAD}`);
        measure("the times it was sent", String(saves().length), "1");
        measure("the years that were sent", yearsSent(), "none");
      }
    report("A stored item, and a read after it that failed");

    // 2. Other years were typed, and they could not be set: the dialog stays open, and the next
    // press sends the same expense with the same key, and then the years.
    for (const [how, answer] of failures)
      for (const what of ["the years", "the register"] as const) {
        const measure = state(
          what === "the years"
            ? `the years could not be set (${how})`
            : `the register could not be read before the years (${how})`,
        );
        const { server, saves, searches, yearsSent } = await openAsset(
          PAID,
          "4",
        );
        server.save = recorded;
        server.register = registerWith(3);
        server[what === "the years" ? "years" : "register"] = answer;
        await sendAndFinish(PAID.send);
        measure("the dialog", dialogState(), `open: ${SAME_BUTTON}`);
        measure("its button", buttonState(PAID.send, true), "on");
        measure("the saved message", savedMessage(), "not shown");
        server.years = done;
        server.register = registerWith(3);
        server.search = firstTry;
        await sendAndFinish(PAID.send);
        const [first, second] = saves();
        measure("the times the item was sent", String(saves().length), "2");
        measure(
          "the key of the next press",
          keyBeside(second, first),
          "the same key",
        );
        measure(
          "the input of the next press",
          inputBeside(second, first),
          "the same input",
        );
        measure("the searches in both presses", searches(), "1");
        measure(
          "the years that were sent",
          yearsSent(),
          what === "the years" ? "4, 4" : "4",
        );
        measure("the dialog after the next press", dialogState(), "closed");
        measure("the message after the next press", savedMessage(), PAID.saved);
      }
    report("A stored item whose other years could not be set");

    // 3. The years step failed, and the next press finds or sends something else.
    const nextPress: [
      name: string,
      change: (server: Server) => void,
      input: "the same input" | "another input",
      years: string,
      dialog: string,
      message: string,
    ][] = [
      [
        "the years were stored",
        (server) => {
          server.register = registerWith(4);
        },
        "the same input",
        "4",
        "closed",
        PAID.saved,
      ],
      [
        "the person changes only the years",
        () => {
          type(screen.getByRole("dialog"), /^Useful life/, "6");
        },
        "the same input",
        "4, 6",
        "closed",
        PAID.saved,
      ],
      [
        "the person changes the cost",
        (server) => {
          type(screen.getByRole("dialog"), /^Cost/, "950");
          server.save = reusedKey;
        },
        "another input",
        "4",
        `open: ${EARLIER_SAVED}`,
        "not shown",
      ],
    ];
    for (const [name, change, input, years, dialog, message] of nextPress) {
      const measure = state(`The years step got no clear answer, and ${name}`);
      const { server, saves, yearsSent } = await openAsset(PAID, "4");
      server.save = recorded;
      server.register = registerWith(3);
      server.years = lost;
      await sendAndFinish(PAID.send);
      server.years = done;
      change(server);
      await sendAndFinish(PAID.send);
      const [first, second] = saves();
      measure("the key", keyBeside(second, first), "the same key");
      measure("the input", inputBeside(second, first), input);
      measure("the years that were sent", yearsSent(), years);
      measure("the dialog", dialogState(), dialog);
      if (dialog !== "closed")
        measure("its button", buttonState(PAID.send, true), "off");
      measure("the saved message", savedMessage(), message);
    }
    {
      // The item may have the 4 years of the first press, so the years of the rule must be sent too.
      const measure = state(
        "The years step got no clear answer, the person types the years of the rule, and the register cannot be read",
      );
      const { server, saves, yearsSent } = await openAsset(PAID, "4");
      server.save = recorded;
      server.register = registerWith(3);
      server.years = lost;
      await sendAndFinish(PAID.send);
      measure("the years of the first press", yearsSent(), "4");
      type(screen.getByRole("dialog"), /^Useful life/, "3");
      server.years = done;
      server.register = notReady;
      await sendAndFinish(PAID.send);
      measure("the dialog", dialogState(), `open: ${SAME_BUTTON}`);
      measure("its button", buttonState(PAID.send, true), "on");
      measure("the saved message", savedMessage(), "not shown");
      server.register = registerWith(4);
      await sendAndFinish(PAID.send);
      const [first, , third] = saves();
      measure("the key", keyBeside(third, first), "the same key");
      measure("the input", inputBeside(third, first), "the same input");
      measure("the years that were sent", yearsSent(), "4, 3");
      measure("the dialog when it is read", dialogState(), "closed");
      measure("the message when it is read", savedMessage(), PAID.saved);
    }
    report("The next press after a years step that failed");

    // 4. The rule of the day bought is 5 years, and the dialog shows today's 3.
    for (const [form, years] of [
      [NO_YEARS_RIGHT, "none"],
      [PAID, "3"],
    ] as const) {
      const measure = state(
        `${form.name}, the day bought has a rule of its own`,
      );
      const { server, saves, yearsSent } = await openAsset(form);
      server.save = recorded;
      server.register = registerWith(5);
      if (form === NO_YEARS_RIGHT) server.years = plain403;
      await sendAndFinish(form.send);
      measure("the years that were sent", yearsSent(), years);
      measure("the dialog", dialogState(), "closed");
      measure("the saved message", savedMessage(), form.saved);
      measure("the times it was sent", String(saves().length), "1");
    }
    report("Who sends the years");

    // 5. Cancel or Escape, and what the page does after it.
    const closings: [
      how: string,
      presses: Partial<Server>[],
      known: boolean,
      years: string | null,
      key: "Cancel" | "Escape",
    ][] = [
      ["no clear answer", [{ save: lost }], false, null, "Cancel"],
      ["no clear answer", [{ save: lost }], false, null, "Escape"],
      ["a reused key", [{ save: reusedKey }], false, null, "Cancel"],
      [
        "no clear answer and then a refusal of the Ledger",
        [{ save: lost }, { save: monthClosed }],
        false,
        null,
        "Cancel",
      ],
      [
        "years that could not be set",
        [{ save: recorded, register: registerWith(3), years: lost }],
        false,
        "4",
        "Cancel",
      ],
      ["a refusal (422)", [{ save: monthClosed }], true, null, "Cancel"],
      ["a refusal (422)", [{ save: monthClosed }], true, null, "Escape"],
    ];
    for (const [how, presses, known, years, key] of closings) {
      const measure = state(`${key} after ${how}`);
      const { server } = await openAsset(PAID, years);
      for (const press of presses) {
        Object.assign(server, press);
        await sendAndFinish(PAID.send);
      }
      const register = heldReads();
      const form = heldReads();
      server.register = register.answer;
      server.form = form.answer;
      if (key === "Cancel") await pressIfThere("Cancel", true);
      else {
        fireEvent.keyDown(document, { key: "Escape" });
        await settled();
      }
      measure("the dialog", dialogState(), "closed");
      measure("the reads of the register", register.count(), known ? "0" : "1");
      measure("the reads of the form", form.count(), known ? "0" : "1");
      measure(
        "the register while the page is read",
        registerShown(),
        known ? "the old one" : "none",
      );
      measure(
        "Add while the page is read",
        buttonState(OPENER),
        known ? "on" : "off",
      );
      measure("the focus while the page is read", focusState(), "kept");
      if (known) continue;
      await register.settle(notReady);
      measure("Add after the read failed", buttonState(OPENER), "off");
      measure("the focus after the read failed", focusState(), "kept");
      await pressIfThere("Try again");
      measure("the focus after Try again", focusState(), "kept");
      await register.settle(registerWith(3));
      measure("the register when it is read", registerShown(), "the new one");
      measure("Add when only the register is read", buttonState(OPENER), "off");
      await form.settle(changedForm);
      measure("Add when both are read", buttonState(OPENER), "on");
      measure("the focus when both are read", focusState(), "kept");
      measure("the dialog when both are read", dialogState(), "closed");
    }
    report("The page after the dialog is closed");

    // 6. Add while the page is read again, and a dialog opened after it.
    {
      const measure = state("After an item is saved");
      const { server } = await openAsset(PAID);
      const register = heldReads();
      const form = heldReads();
      server.save = recorded;
      // The first read of the register is the one of the dialog.
      server.register = once(registerWith(3), register.answer);
      server.form = form.answer;
      await sendAndFinish(PAID.send);
      measure("the dialog", dialogState(), "closed");
      measure("the saved message", savedMessage(), PAID.saved);
      measure("the reads of the register", register.count(), "1");
      measure("the reads of the form", form.count(), "1");
      measure("Add while the page is read", buttonState(OPENER), "off");
      measure("the focus while the page is read", focusState(), "kept");
      await register.settle(changedRegister);
      measure("the register when it is read", registerShown(), "the new one");
      measure("Add when only the register is read", buttonState(OPENER), "off");
      await form.settle(changedForm);
      measure("Add when both are read", buttonState(OPENER), "on");
      measure("the focus when both are read", focusState(), "kept");
      measure(
        "a dialog opened when both are read",
        await newDialogData(),
        "7 years, bought 05/11/2026",
      );
    }
    {
      const measure = state("After an item is thrown away");
      const { server } = showAssets(null);
      type(await openDispose("Sofa, Unit 205"), /^Reason/, "Broken");
      const register = heldReads();
      server.register = register.answer;
      await sendAndFinish("Confirm: thrown away");
      measure("the dialog", dialogState(), "closed");
      measure(
        "the saved message",
        savedMessage(),
        "FA260001 is out of the books.",
      );
      measure("the reads of the register", register.count(), "1");
      measure("Add while the page is read", buttonState(OPENER), "off");
      measure("the focus while the page is read", focusState(), "kept");
      // The item is out of the books, so the button that opened the dialog goes.
      await register.settle(registerWith(3, { assets: [THROWN_AWAY, LAPTOP] }));
      measure("the register when it is read", registerShown(), "the new one");
      measure("the button of the item", buttonState(SOFA_LEAVES), "not there");
      measure("Add when the page is read", buttonState(OPENER), "on");
      measure("the focus when the page is read", focusState(), "kept");
    }
    for (const last of ["the register", "the form"] as const) {
      const measure = state(`Coming back to the page, ${last} is read last`);
      const { server, comeBack } = showAssets(null);
      await screen.findByText("Sofa, Unit 205");
      await settled();
      const register = heldReads();
      const form = heldReads();
      server.register = register.answer;
      server.form = form.answer;
      comeBack();
      await settled();
      measure("the reads of the register", register.count(), "1");
      measure("the reads of the form", form.count(), "1");
      measure("Add while both are read", buttonState(OPENER), "off");
      if (last === "the register") await form.settle(changedForm);
      else await register.settle(changedRegister);
      measure("Add while one is read", buttonState(OPENER), "off");
      if (last === "the register") await register.settle(changedRegister);
      else await form.settle(changedForm);
      measure("Add when both are read", buttonState(OPENER), "on");
      measure(
        "a dialog opened when both are read",
        await newDialogData(),
        "7 years, bought 05/11/2026",
      );
    }
    report("Add while the page is read again");

    // 7. Only the form cannot be read: the page says it, and Try again reads it.
    for (const when of [
      "when the page opens",
      "after Cancel",
      "on coming back to the page",
    ] as const) {
      const measure = state(`The form cannot be read ${when}`);
      const opened =
        when === "after Cancel"
          ? await openAsset(PAID)
          : showAssets(
              null,
              when === "when the page opens" ? { form: notReady } : {},
            );
      const { server, comeBack } = opened;
      if (when === "after Cancel") {
        await sendAndFinish(PAID.send);
        server.form = notReady;
        await pressIfThere("Cancel", true);
      } else {
        await screen.findByText("Sofa, Unit 205");
        await settled();
        if (when === "on coming back to the page") {
          server.form = notReady;
          comeBack();
          await settled();
        }
      }
      measure("the sentence about it", formNote(), "shown");
      measure("the register", registerShown(), "the old one");
      measure("Add", buttonState(OPENER), "off");
      const form = heldReads();
      server.form = form.answer;
      await pressIfThere("Try again");
      measure("the reads of the form after Try again", form.count(), "1");
      measure("Add while the form is read", buttonState(OPENER), "off");
      measure("the focus while the form is read", focusState(), "kept");
      await form.settle(changedForm);
      measure("the sentence when it is read", formNote(), "not shown");
      measure("Add when it is read", buttonState(OPENER), "on");
      measure("the focus when it is read", focusState(), "kept");
      measure("the dialog when it is read", dialogState(), "closed");
    }
    {
      const measure = state("A person who only reads the register");
      const form = heldReads();
      showAssets(new Set(["ledger.read"]), { form: form.answer });
      await screen.findByText("Sofa, Unit 205");
      await settled();
      measure("the reads of the form", form.count(), "0");
      measure("the sentence about the form", formNote(), "not shown");
      measure(
        "Loading",
        shownText(screen.queryByText("Loading…") !== null),
        "not shown",
      );
    }
    report("A form that cannot be read");

    // 8. The person leaves the page and comes back while the dialog is open, so the page is read.
    for (const form of [PAID, NEW_SUPPLIER])
      for (const how of ["new data", "a failure"] as const)
        for (const running of [false, true]) {
          const measure = state(
            `${form.name}, the page gets ${how} ${running ? "while a save is running that then gets no clear answer" : "after no clear answer"}`,
          );
          const { server, saves, comeBack } = await openAsset(form);
          let lose: () => void = () => undefined;
          if (running)
            server.save = () =>
              new Promise<Response>((_resolve, reject) => {
                lose = () => {
                  reject(new TypeError("Failed to fetch"));
                };
              });
          const register = heldReads();
          const formRead = heldReads();
          server.register = register.answer;
          server.form = formRead.answer;
          if (running) await pressIfThere(form.send, true);
          else await sendAndFinish(form.send);
          await waitFor(() => {
            expect(saves(), `${form.name}: the item is not sent`).toHaveLength(
              1,
            );
          });
          comeBack();
          await settled();
          measure("the reads of the register", register.count(), "1");
          measure("the reads of the form", formRead.count(), "1");
          await register.settle(
            how === "new data" ? changedRegister : notReady,
          );
          await formRead.settle(how === "new data" ? changedForm : notReady);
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
          measure("its button", buttonState(form.send, true), "on");
          server.save = recorded;
          server.register = registerWith(3);
          server.form = changedForm;
          await sendAndFinish(form.send);
          const [first, second] = saves();
          measure("the times it was sent", String(saves().length), "2");
          measure(
            "the key of the next press",
            keyBeside(second, first),
            "the same key",
          );
          measure(
            "the input of the next press",
            inputBeside(second, first),
            "the same input",
          );
          measure("the dialog after the next press", dialogState(), "closed");
          measure("the saved message", savedMessage(), form.saved);
        }
    report("A read of the page while the dialog is open");

    // 9. The same for "Sold or thrown away", which sends no key: it is open after no clear answer,
    // and the page then cannot be read.
    for (const broken of [["form"], ["register", "form"]] as const) {
      const measure = state(`the ${broken.join(" and the ")} cannot be read`);
      const { server, disposals, comeBack } = showAssets(null, {
        dispose: lost,
      });
      const dialog = await openDispose("Sofa, Unit 205");
      type(dialog, /^Money received/, "600");
      type(dialog, "Money went to", "1020");
      type(dialog, /^Reason/, "Sold to a tenant");
      await sendAndFinish("Confirm: sold");
      measure(
        "the dialog after no clear answer",
        dialogState(),
        `open: ${NOT_KNOWN}`,
      );
      for (const part of broken) server[part] = notReady;
      comeBack();
      await settled();
      measure(
        "the dialog after the failed read",
        dialogState(),
        `open: ${NOT_KNOWN}`,
      );
      measure(
        "the typed values after the failed read",
        disposeFields(),
        "600, 1020, Sold to a tenant",
      );
      await sendAndFinish("Confirm: sold");
      const [first, second] = disposals();
      measure("the times it was sent", String(disposals().length), "2");
      measure(
        "the input of the next press",
        inputBeside(second, first),
        "the same input",
      );
      const register = heldReads();
      const form = heldReads();
      server.register = register.answer;
      server.form = form.answer;
      await pressIfThere("Cancel", true);
      measure("the dialog after Cancel", dialogState(), "closed");
      measure("the focus after Cancel", focusState(), "kept");
      measure(
        "the reads after Cancel",
        `${register.count()} and ${form.count()}`,
        "1 and 1",
      );
      await register.settle(answers(200, { data: DATA }));
      await form.settle(answers(200, { data: FORM }));
      measure("the dialog when the page is read", dialogState(), "closed");
      measure("the button that opens it", buttonState(SOFA_LEAVES), "on");
      measure("the focus when the page is read", focusState(), "kept");
    }
    report("Sold or thrown away, and a read of the page that failed");
  });

  it("TEST-FE-2864 (UX-45, DL-281, DL-397) Add fixed asset: the warning about a repeated bill and its reason count only for the bill they were shown for; when the cost, the day bought, the supplier or pay later changes, by hand or by Read the bill, the warning goes away, and the next press checks the changed bill and never sends the old reason for another record, also after no clear answer; the same bill typed another way and the other fields keep the warning and the reason; when the bill changes while a press runs and the old bill repeats one, the dialog says that this was not saved", async () => {
    const { state, report } = faultList();
    const REASON = "Bought twice";
    const NEW_REASON = "Two orders on one day";
    const SEEN: RepeatedBill = {
      kind: "EXPENSE",
      id: "x-8",
      number: "EX260008",
      spent_on: "2026-11-03",
      amount_cents: 90_000,
      currency: "USD",
      original_amount_minor: null,
      supplier_name: "Sok Hardware",
      why: "SAME_SUPPLIER_AMOUNT",
    };
    const OTHER: RepeatedBill = { ...SEEN, id: "x-9", number: "EX260009" };
    const twoSuppliers = answers(200, {
      data: {
        ...FORM,
        suppliers: [...FORM.suppliers, { id: "sup-2", name: "Kim Paint" }],
      },
    });

    /** A field that the search and the server compare. */
    interface Counted {
      name: string;
      label: RegExp;
      from: string;
      to: string;
    }
    const cost: Counted = {
      name: "another cost",
      label: /^Cost/,
      from: "900",
      to: "950",
    };
    const day: Counted = {
      name: "another day",
      label: /^Date bought/,
      from: "04/11/2026",
      to: "03/11/2026",
    };
    const counted = [
      cost,
      day,
      {
        name: "another supplier",
        label: /^Supplier/,
        from: "Sok Hardware",
        to: "Kim Paint",
      },
      {
        name: "paid now and not later",
        label: /^Paid from/,
        from: "LATER",
        to: "1020",
      },
    ];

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
      const notice = screen.queryByText(REPEATED)?.closest(".ui-notice");
      if (notice === null || notice === undefined) return "not shown";
      const records = [...notice.querySelectorAll("li")].map((line) =>
        line.textContent.replace(/ on .*$/, ""),
      );
      const field = whyField();
      return `records: ${records.join(" and ") || "none"}, reason: ${field === null ? "no field" : field.value || "empty"}`;
    };
    const NO_REASON = "save with no reason";
    const saveWith = (reason: string) => `save with the reason ${reason}`;

    /** Opens the dialog with everything typed. The made-up server works like the real one: it
     * refuses a repeated bill with no reason, and saves it with any reason. */
    const openForm = async (form: AssetForm, bill: Partial<BillApi> = {}) => {
      const now: {
        repeats: RepeatedBill[];
        /** Its own check finds a repeated bill that the search does not find. */
        blind: boolean;
        /** What it answers to each save now, whatever is sent. */
        instead: Answer | null;
        search: Answer | null;
      } = { repeats: [], blind: false, instead: null, search: null };
      let made: string[] = [];
      const { server, saves } = showAssets(
        form.capabilities,
        { form: twoSuppliers, register: registerWith(3) },
        bill,
      );
      server.search = () => {
        made.push("search");
        return (now.search ?? answers(200, { data: now.repeats }))();
      };
      server.save = () => {
        const reason = (
          JSON.parse(saves().at(-1)?.body ?? "") as {
            bill: { repeat_reason: string | null };
          }
        ).bill.repeat_reason;
        made.push(reason === null ? NO_REASON : saveWith(reason));
        if (now.instead !== null) return now.instead();
        const repeated = now.blind || now.repeats.length > 0;
        return (repeated && reason === null ? repeatedBill : recorded)();
      };
      await openAndFill(form);
      /** The calls since the last time, in their order. */
      const calls = () => {
        const text = made.join(", ") || "none";
        made = [];
        return text;
      };
      return {
        now,
        server,
        saves,
        calls,
        /** Presses the send button when the dialog is still open, and gives the calls. */
        press: async () => {
          await sendAndFinish(form.send);
          return calls();
        },
      };
    };
    type Measure = ReturnType<typeof state>;
    /** Opens the dialog, gets the warning and types a reason. */
    const openWarned = async (
      measure: Measure,
      form: AssetForm,
      first: RepeatedBill[] = [SEEN],
      bill: Partial<BillApi> = {},
    ) => {
      const opened = await openForm(form, bill);
      opened.now.repeats = first;
      measure("the calls of the first press", await opened.press(), "search");
      measure("the first warning", warning(), warningWith(first, "empty"));
      typeWhy(REASON);
      return opened;
    };
    const savedAtLast = (measure: Measure) => {
      measure("the dialog at the end", dialogState(), "closed");
      measure("the saved message", savedMessage(), PAID.saved);
    };

    // 1. The warning right after a change, and after the change back. Nothing is pressed yet.
    const payLater: Counted = {
      name: "paid later and not now",
      label: /^Paid from/,
      from: "1020",
      to: "LATER",
    };
    for (const [form, fields] of [
      [PAY_LATER, counted],
      [PAID, [cost, day, payLater]],
    ] as const)
      for (const field of fields) {
        const measure = state(`${form.name}, ${field.name}`);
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
    for (const [form, name, label, value] of [
      [PAY_LATER, "the same cost typed another way", /^Cost/, "900.00"],
      [
        PAY_LATER,
        "the same supplier in other capitals",
        /^Supplier/,
        "SOK hardware",
      ],
      [PAY_LATER, "another name", /^Item/, "Laptop for the office"],
      [PAY_LATER, "another account", /^Account/, "1520"],
      [PAY_LATER, "another Unit", /^Unit/, "unit-1"],
      [PAY_LATER, "other years", /^Useful life/, "4"],
      [PAID, "paid from another account", /^Paid from/, "1010"],
    ] as const) {
      const measure = state(`${form.name}, ${name}`);
      const { press } = await openWarned(measure, form);
      typeIn(label, value);
      measure("the warning", warning(), warningWith([SEEN], REASON));
      measure("the calls of the next press", await press(), saveWith(REASON));
      savedAtLast(measure);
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
    for (const unclear of [false, true]) {
      for (const field of counted)
        for (const { name, first, repeats, blind, kept } of outcomes) {
          const measure = state(
            `${field.name}${unclear ? " after no clear answer" : ""}, ${name}`,
          );
          const { now, press, saves } = await openWarned(
            measure,
            PAY_LATER,
            first,
          );
          if (unclear) {
            now.instead = lost;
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
            now.instead = null;
          }
          typeIn(field.label, field.to);
          Object.assign(now, { repeats, blind });
          const found = repeats.length > 0;
          const right = unclear
            ? [NO_REASON, ...(found || blind ? ["search"] : [])]
            : [
                "search",
                ...(found ? [] : [NO_REASON]),
                ...(blind ? ["search"] : []),
              ];
          measure(
            "the calls of the next press",
            await press(),
            right.join(", "),
          );
          if (found || blind) {
            measure(
              "the warning after that press",
              warning(),
              warningWith(repeats, kept ? REASON : "empty"),
            );
            measure("the dialog after that press", dialogState(), "open");
            // An item that is saved by now has no more presses.
            if (dialogState() === "closed") continue;
            measure("its button", buttonState(PAY_LATER.send, true), "on");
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
              saves().some(
                (one) => keyBeside(one, saves()[0]) !== "the same key",
              ),
            ),
            "not shown",
          );
        }
      report(
        unclear
          ? "The press after a change, after no clear answer"
          : "The press after a change",
      );
    }

    // 4. No clear answer: the first try was saved, or the bill is not changed.
    for (const field of counted) {
      const measure = state(
        `${field.name} after no clear answer, the first try was saved`,
      );
      const { now, press } = await openWarned(measure, PAY_LATER);
      now.instead = lost;
      await press();
      typeIn(field.label, field.to);
      now.instead = reusedKey;
      measure("the calls of the next press", await press(), NO_REASON);
      measure("the dialog", dialogState(), `open: ${EARLIER_SAVED}`);
      measure("its button", buttonState(PAY_LATER.send, true), "off");
    }
    {
      const measure = state("The same bill after no clear answer");
      const { now, press, saves } = await openWarned(measure, PAY_LATER);
      now.instead = lost;
      await press();
      now.instead = null;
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

    // 5. Read the bill fills the fields after the warning. An item that is paid now has no
    // supplier, so a supplier that is read there says nothing about the bill.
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
    /** Adds a photo of the bill to the form, which says "No bill". */
    const addPhoto = async (form: AssetForm) => {
      const dialog = screen.getByRole("dialog");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "I have a bill after all" }),
      );
      fireEvent.change(
        within(dialog).getByTestId(
          `bill-${form === PAID ? "record_expense" : "supplier_bill"}-file`,
        ),
        { target: { files: [billFile()] } },
      );
      await within(dialog).findByRole("img", { name: "Bill photo 1" });
    };
    const readTheBill = async () => {
      const dialog = screen.getByRole("dialog");
      fireEvent.click(
        await within(dialog).findByRole("button", { name: "Read the bill" }),
      );
      await within(dialog).findByText(/^The AI read/);
    };
    for (const [form, name, read, changed] of [
      [
        PAY_LATER,
        "another cost",
        { currency: "USD", total_minor: 95_000 },
        true,
      ],
      [PAY_LATER, "another day", { bill_date: "2026-11-03" }, true],
      [PAY_LATER, "another supplier", { supplier_name: "Kim Paint" }, true],
      [
        PAY_LATER,
        "the same cost, day and supplier",
        {
          currency: "USD",
          total_minor: 90_000,
          bill_date: "2026-11-04",
          supplier_name: "SOK HARDWARE",
        },
        false,
      ],
      [PAID, "a supplier", { supplier_name: "Kim Paint" }, false],
    ] as const) {
      const measure = state(`${form.name}, Read the bill fills ${name}`);
      const { now, press } = await openWarned(measure, form, [SEEN], {
        askReading: () =>
          Promise.resolve(reading("DONE", { ...NOTHING_READ, ...read })),
      });
      await addPhoto(form);
      measure(
        "the warning before the reading",
        warning(),
        warningWith([SEEN], REASON),
      );
      await readTheBill();
      measure(
        "the warning after the reading",
        warning(),
        changed ? "not shown" : warningWith([SEEN], REASON),
      );
      if (changed) now.repeats = [OTHER];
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
      name: "Another cost while the search runs",
      held: "search",
      unclear: false,
      how: "typed",
    };
    const saveRuns: Meanwhile = {
      ...searchRuns,
      name: "Another cost while the save runs",
      held: "save",
    };
    const saveRunsAgain: Meanwhile = {
      ...saveRuns,
      name: "Another cost while the save runs after no clear answer",
      unclear: true,
    };
    const meanwhile: Meanwhile[] = [
      searchRuns,
      saveRuns,
      saveRunsAgain,
      {
        ...searchRuns,
        name: "Read the bill fills another cost while the search runs",
        how: "read",
      },
      {
        ...searchRuns,
        name: "The same cost typed another way while the search runs",
        how: "the same bill",
      },
      {
        ...saveRuns,
        name: "The same cost typed another way while the save runs",
        how: "the same bill",
      },
    ];
    /** Opens the dialog, and changes the bill while a press runs that finds a repeated bill. */
    const changeMeanwhile = async (
      measure: Measure,
      { held, unclear, how }: Meanwhile,
    ) => {
      const opened = await openForm(PAY_LATER, {
        askReading: () =>
          Promise.resolve(
            reading("DONE", {
              ...NOTHING_READ,
              currency: "USD",
              total_minor: 95_000,
            }),
          ),
      });
      const { now, calls, press } = opened;
      if (how === "read") await addPhoto(PAY_LATER);
      if (unclear) {
        now.instead = lost;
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
      const running = heldReads();
      now[part] = running.answer;
      await pressIfThere(PAY_LATER.send, true);
      await waitFor(() => {
        expect(running.count(), `no ${held} is sent`).toBe("1");
      });
      if (how === "read") await readTheBill();
      else typeIn(cost.label, how === "typed" ? cost.to : "900.00");
      // The search after the refusal of the save finds the record too.
      now[part] = null;
      now.repeats = [SEEN];
      await running.settle(
        held === "search" ? answers(200, { data: [SEEN] }) : repeatedBill,
      );
      await waitFor(() => {
        expect(
          buttonState("Cancel", true),
          `the ${held} does not end`,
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
      measure("its button", buttonState(PAY_LATER.send, true), "on");
      return { ...opened, changed };
    };
    for (const one of meanwhile) {
      const measure = state(one.name);
      const { now, press, saves, changed } = await changeMeanwhile(
        measure,
        one,
      );
      if (changed) {
        now.repeats = [OTHER];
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
    // Cancel reads the page again only after a press with no clear answer.
    for (const one of [searchRuns, saveRuns, saveRunsAgain]) {
      const measure = state(`${one.name}, then Cancel`);
      const { server } = await changeMeanwhile(measure, one);
      const register = heldReads();
      server.register = register.answer;
      await pressIfThere("Cancel", true);
      measure("the dialog after Cancel", dialogState(), "closed");
      measure(
        "the reads of the register after Cancel",
        register.count(),
        one.unclear ? "1" : "0",
      );
    }
    report("A change while a press runs");
  });
});

describe("The AI read of a bill photo in Add fixed asset (DL-281, T61)", () => {
  it("TEST-FE-2897 when the total of a bill cannot fill the cost, Add fixed asset says why after the read: no riel rate, or no clear total; a total that is not used is not counted as a field that was read", async () => {
    const NO_RATE =
      "The bill says 2,870,000 ៛. There is no riel rate, so the app cannot fill the amount. Please type it in dollars.";
    const NO_TOTAL =
      "No clear total was read from this bill. Please type the amount.";
    for (const [what, total, says, other] of [
      ["riel with no rate", 2_870_000, NO_RATE, NO_TOTAL],
      ["no total", null, NO_TOTAL, NO_RATE],
    ] as const) {
      cleanup();
      const where = `Add fixed asset, ${what}`;
      const read: BillRead = {
        ...READ,
        bill_date: "2026-11-03",
        currency: "KHR",
        total_minor: total,
      };
      show(
        fakeAssets(),
        fakeSpending({
          form: vi.fn(() => Promise.resolve({ ...FORM, rate: null })),
          bill: fakeBillApi({
            askReading: vi.fn(() => Promise.resolve(reading("DONE", read))),
          }),
        }),
      );
      const dialog = await openDialog();
      const cost = within(dialog).getByLabelText<HTMLInputElement>(/^Cost/);
      fireEvent.change(within(dialog).getByTestId("bill-record_expense-file"), {
        target: { files: [billFile()] },
      });
      await within(dialog).findByRole("img", { name: "Bill photo 1" });
      fireEvent.click(
        await within(dialog).findByRole("button", { name: "Read the bill" }),
      );
      const count = await within(dialog).findByText(/^The AI read \d/);
      const warnings = [...dialog.querySelectorAll(".ui-notice.warn")]
        .map((notice) => notice.textContent)
        .join(" ");
      // The set-up: nothing fills the cost.
      expect(cost.value, `${where}: the cost after the read`).toBe("");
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
});

describe("The wrong boxes of Add fixed asset (UX-46, T32)", () => {
  it("TEST-FE-2887 a refused Add fixed asset marks each wrong box aria-invalid, pointing to its red message, and the error summary lists all 6", async () => {
    render(
      <>
        <FixedAssetsPage
          active
          api={fakeAssets()}
          capabilities={null}
          language="en"
          propertyId="prop-1"
          spendingApi={fakeSpending()}
        />
        <ErrorSummaries language="en" />
      </>,
    );
    const dialog = await openDialog();
    // Paid later with No bill; item, day, cost, supplier and reason are empty, and years is 0.
    fireEvent.change(within(dialog).getByLabelText("Paid from"), {
      target: { value: "LATER" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "No bill" }));
    fireEvent.change(within(dialog).getByLabelText(/^Useful life/), {
      target: { value: "0" },
    });
    fireEvent.change(
      within(dialog).getByLabelText(/^Date bought/, { selector: "input" }),
      { target: { value: "" } },
    );
    const send = dialog.querySelector<HTMLElement>('button[type="submit"]');
    if (send === null) throw new Error("the dialog has no submit button");
    fireEvent.click(send);
    await within(dialog).findByText("Write why there is no bill.");
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });

    // Each box with the red message it must point to, in the form's order.
    const boxes = [
      ["fa-n", "fa-n-e"],
      ["fa-d", "fa-d-e"],
      ["fa-c", "fa-c-e"],
      ["fa-y", "fa-y-e"],
      ["fa-sup", "fa-sup-e"],
      ["bill-supplier_bill-why", "bill-supplier_bill-e"],
    ] as const;
    const labels: string[] = [];
    for (const [id, message] of boxes) {
      // The set-up: the red message of this box is shown.
      expect(document.getElementById(message)).toHaveClass("ui-error");
      const box = document.getElementById(id);
      if (box === null) throw new Error(`the box ${id} is not on the page`);
      const label = (box as HTMLInputElement).labels?.[0]?.cloneNode(true) as
        | Element
        | undefined;
      for (const extra of label?.querySelectorAll(".req") ?? []) extra.remove();
      const name = label?.textContent.replace(/\s+/g, " ").trim() ?? id;
      labels.push(name);
      expect
        .soft(
          box.getAttribute("aria-invalid"),
          `Add fixed asset: the ${name} box is not marked aria-invalid`,
        )
        .toBe("true");
      expect
        .soft(
          (box.getAttribute("aria-describedby") ?? "").split(/\s+/),
          `Add fixed asset: the ${name} box does not point to its red message ${message}`,
        )
        .toContain(message);
    }
    expect
      .soft(
        within(dialog).queryByText("Check these 6 boxes"),
        'Add fixed asset: the error summary "Check these 6 boxes" is not shown',
      )
      .not.toBeNull();
    expect
      .soft(
        [...dialog.querySelectorAll(".ui-errsum-line")].map(
          (line) => line.textContent.split(":")[0],
        ),
        "Add fixed asset: the error summary does not list the 6 wrong boxes in the form's order",
      )
      .toEqual(labels);
  });
});
