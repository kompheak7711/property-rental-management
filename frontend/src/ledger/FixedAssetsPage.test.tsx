import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { billFile, fakeBillApi } from "../test/billFixtures";

import type { AssetRegister, AssetsApi, FixedAsset } from "./assetsClient";
import { FixedAssetsPage } from "./FixedAssetsPage";
import type { ExpenseRow, SpendingApi, SpendingForm } from "./spendingClient";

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
    expect(spending.recordExpense).toHaveBeenCalledWith("prop-1", {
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
    });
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
    );
    expect(assets.changeLife).not.toHaveBeenCalled();
  });
});

describe("Fixed assets: sold or thrown away (DL-376)", () => {
  async function openDispose(name: string): Promise<HTMLElement> {
    fireEvent.click(
      await screen.findByRole("button", {
        name: `Sold or thrown away: ${name}`,
      }),
    );
    return screen.findByRole("dialog");
  }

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
