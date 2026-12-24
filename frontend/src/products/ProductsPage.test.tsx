import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ErrorSummaries } from "../shell/errorSummary";
import { useFocusAfterRefusedForm } from "../shell/focusRefused";
import {
  type Catalogue,
  type Locations,
  type Movement,
  type Product,
  ProductsError,
  type ProductsApi,
  priceFor,
  quantityFromText,
} from "./productsClient";
import { ProductsPage, type ProductsTab } from "./ProductsPage";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "#/");
});

function product(extra: Partial<Product>): Product {
  return {
    product_id: "p-fan",
    sku: "P0001",
    name_en: "Fan",
    name_kh: "កង្ហារ",
    description: null,
    category_code: "APPLIANCES",
    kind: "ITEM",
    measure_unit: "PIECE",
    cost_usd_cents: 1000,
    mark_up_basis_points: 2000,
    min_mark_up_basis_points: 1500,
    max_mark_up_basis_points: null,
    price_usd_cents: 1200,
    real_mark_up_basis_points: 2000,
    reorder_level: 2,
    reorder_quantity: 5,
    discontinued: false,
    version: 3,
    stock: "3",
    low_stock: false,
    ...extra,
  };
}

const FAN = product({});
const KETTLE = product({
  product_id: "p-kettle",
  sku: "P0002",
  name_en: "Kettle",
  name_kh: null,
  stock: "1",
  low_stock: true,
});
const OLD = product({
  product_id: "p-old",
  sku: "P0003",
  name_en: "Old lamp",
  name_kh: null,
  discontinued: true,
  stock: "2",
});
const CLEANING = product({
  product_id: "p-clean",
  sku: "P0004",
  name_en: "Room cleaning",
  name_kh: null,
  category_code: "SERVICES",
  kind: "SERVICE",
  measure_unit: "TIME",
  cost_usd_cents: 333,
  price_usd_cents: 400,
  reorder_level: null,
  reorder_quantity: null,
  stock: "0",
});

const CATALOGUE: Catalogue = {
  rules: {
    mark_up_basis_points: 2000,
    min_mark_up_basis_points: 1500,
    max_mark_up_basis_points: null,
    price_round_up_usd_cents: 10,
  },
  categories: [
    { code: "FURNITURE", name_en: "Furniture", name_kh: null, kind: "ITEM" },
    {
      code: "APPLIANCES",
      name_en: "Appliances",
      name_kh: "ឧបករណ៍",
      kind: "ITEM",
    },
    { code: "SERVICES", name_en: "Services", name_kh: null, kind: "SERVICE" },
  ],
  products: [FAN, KETTLE, OLD, CLEANING],
};

const CABINET = "item-cabinet";
const BEDROOM = "item-bedroom";
const LOCATIONS: Locations = {
  places: [
    {
      unit_id: "unit-w01",
      unit_number: "W01",
      for_rent: false,
      item_id: CABINET,
      name_en: "Cabinet",
      name_kh: "ទូ",
      number: 1,
      stock: [
        {
          product_id: "p-fan",
          sku: "P0001",
          name_en: "Fan",
          measure_unit: "PIECE",
          quantity: "2",
        },
        {
          product_id: "p-old",
          sku: "P0003",
          name_en: "Old lamp",
          measure_unit: "PIECE",
          quantity: "2",
        },
      ],
    },
    {
      unit_id: "unit-w01",
      unit_number: "W01",
      for_rent: false,
      item_id: CABINET,
      name_en: "Cabinet",
      name_kh: "ទូ",
      number: 2,
      stock: [],
    },
    {
      unit_id: "unit-101",
      unit_number: "U101",
      for_rent: true,
      item_id: BEDROOM,
      name_en: "Bedroom",
      name_kh: null,
      number: 1,
      stock: [
        {
          product_id: "p-fan",
          sku: "P0001",
          name_en: "Fan",
          measure_unit: "PIECE",
          quantity: "1",
        },
      ],
    },
    {
      unit_id: "unit-102",
      unit_number: "U102",
      for_rent: true,
      item_id: BEDROOM,
      name_en: "Bedroom",
      name_kh: null,
      number: 1,
      stock: [],
    },
  ],
  features: [
    { item_id: CABINET, name_en: "Cabinet", name_kh: "ទូ" },
    { item_id: BEDROOM, name_en: "Bedroom", name_kh: null },
  ],
};

const MOVEMENT: Movement = {
  movement_number: "SM260001",
  kind: "PURCHASE",
  product_id: "p-fan",
  sku: "P0001",
  product_name_en: "Fan",
  measure_unit: "PIECE",
  quantity: "3",
  unit_id: "unit-w01",
  unit_number: "W01",
  place_item_id: CABINET,
  place_name_en: "Cabinet",
  place_name_kh: "ទូ",
  place_number: 1,
  unit_cost_usd_cents: 1000,
  supplier: "Market",
  receipt_reference: "R-1",
  reason: null,
  business_date: "2026-11-03",
  recorded_at: "2026-11-03T03:00:00Z",
  recorded_by_name: "Vanna",
};

function apiOf(extra: Partial<ProductsApi> = {}) {
  return {
    catalogue: vi.fn(() => Promise.resolve(CATALOGUE)),
    addProduct: vi.fn(() => Promise.resolve(CATALOGUE)),
    changeProduct: vi.fn(() => Promise.resolve(CATALOGUE)),
    setMarkUps: vi.fn(() => Promise.resolve(CATALOGUE)),
    setServiceCost: vi.fn(() => Promise.resolve(CATALOGUE)),
    prices: vi.fn(() =>
      Promise.resolve([
        {
          price_usd_cents: 1200,
          cost_usd_cents: 1000,
          mark_up_basis_points: 2000,
          cause: "PURCHASE" as const,
          created_at: "2026-11-03T03:00:00Z",
          created_by_name: "Vanna",
        },
      ]),
    ),
    movements: vi.fn(() => Promise.resolve([MOVEMENT])),
    recordMovement: vi.fn(() => Promise.resolve("SM260002")),
    recordMovements: vi.fn(() => Promise.resolve(["SM260003", "SM260004"])),
    locations: vi.fn(() => Promise.resolve(LOCATIONS)),
    addPlace: vi.fn(() => Promise.resolve(3)),
    ...extra,
  };
}

const STAFF = new Set(["products.read", "stock.purchase", "stock.transfer"]);
const MANAGER = new Set([...STAFF, "products.manage", "stock.adjust"]);
const OWNER = new Set([...MANAGER, "products.prices"]);

function show(
  tab: ProductsTab,
  api: ProductsApi,
  capabilities: ReadonlySet<string>,
  language: "en" | "km" = "en",
) {
  return render(
    <ProductsPage
      active
      api={api}
      capabilities={capabilities}
      language={language}
      propertyId="property-1"
      tab={tab}
    />,
  );
}

// Property fix 1 (owner 14/11/2026): a product's Edit, Mark-up, Cost and Prices buttons sit
// in its one "Edit" menu, so a test opens that menu first.
async function openEdit(scope: HTMLElement, name: string) {
  const summary = within(scope).getByLabelText(`Edit: ${name}`);
  fireEvent.click(summary);
  await waitFor(() => {
    expect(
      summary.closest("details")?.querySelector(".ui-rowmenu-list"),
    ).not.toBeNull();
  });
}

function change(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

/** The texts a box points to with aria-describedby, in their order. */
function describedBy(box: HTMLElement): string[] {
  return (box.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .map((id) => document.getElementById(id))
    .filter((one) => one !== null)
    .map((one) => one.textContent);
}

/** The red message that a box points to in its own field; "" when there is none. */
function messageAt(box: HTMLElement): string {
  return (box.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .map((id) => document.getElementById(id))
    .filter((one) => one !== null)
    .filter(
      (one) =>
        one.classList.contains("ui-error") &&
        box.closest(".ui-field")?.contains(one) === true,
    )
    .map((one) => one.textContent)
    .join(" ");
}

/** A refused box is marked, and the message it points to in its own field has these words. */
function refusedAt(
  form: string,
  name: string,
  label: string | RegExp,
  words: string,
) {
  const box = screen.getByLabelText(label);
  expect
    .soft(
      box.getAttribute("aria-invalid"),
      `${form}: the ${name} box is not marked aria-invalid`,
    )
    .toBe("true");
  const said = messageAt(box);
  expect
    .soft(
      said,
      `${form}: the message that the ${name} box points to in its own field is "${said}"`,
    )
    .toContain(words);
}

describe("Building › Products (V1.1 part 4, DL-121)", () => {
  it("TEST-FE-1143 the Products tab shows each product's stock, cost, mark-up and price with Low stock and Discontinued, and only the buttons the person's rights allow", async () => {
    const api = apiOf();
    show("products", api, STAFF);
    const table = await screen.findByRole("region", { name: "Products" });
    // Products review (owner 16/11/2026): no rule lines above or under the list.
    expect(within(table).queryByText(/New products get a mark-up/)).toBeNull();
    expect(within(table).queryByText(/never deleted/)).toBeNull();
    const fan = within(table).getByText("Fan").closest("tr");
    expect(fan).not.toBeNull();
    if (fan === null) return;
    expect(within(fan).getByText("P0001")).toBeTruthy();
    expect(within(fan).getByText("$10.00")).toBeTruthy();
    expect(within(fan).getByText("20%")).toBeTruthy();
    expect(within(fan).getByText("$12.00")).toBeTruthy();
    const kettle = within(table).getByText("Kettle").closest("tr");
    expect(kettle?.textContent).toContain("Low stock");
    // The stock number says Set or Piece (no "Unit" column) and is orange when low; the
    // category is a small line under the name.
    expect(
      within(table).queryByRole("columnheader", { name: "Unit" }),
    ).toBeNull();
    expect(kettle?.querySelector("td.ui-lowstock")?.textContent).toMatch(
      / \d+ Piece$/,
    );
    expect(fan.querySelector(".ui-subline")?.textContent).not.toBe("");
    const old = within(table).getByText("Old lamp").closest("tr");
    expect(old?.textContent).toContain("Discontinued");
    expect(old?.textContent).not.toContain("Low stock");
    const service = within(table).getByText("Room cleaning").closest("tr");
    expect(service?.textContent).toContain("Service");
    // Staff see the products and their prices, but add and change nothing.
    await openEdit(table, "Fan");
    expect(screen.queryByRole("button", { name: "Add product" })).toBeNull();
    expect(
      within(table).queryByRole("button", { name: "Details: Fan" }),
    ).toBeNull();
    expect(
      within(table).queryByRole("button", { name: "Mark-up: Fan" }),
    ).toBeNull();
    fireEvent.click(within(table).getByRole("button", { name: "Prices: Fan" }));
    const history = await screen.findByRole("dialog", {
      name: "Prices of Fan",
    });
    expect(await within(history).findByText("Purchase")).toBeTruthy();
    expect(within(history).getByText("Vanna")).toBeTruthy();
    expect(api.prices).toHaveBeenCalledWith("property-1", "p-fan");
    cleanup();

    show("products", apiOf(), MANAGER);
    const managed = await screen.findByRole("region", { name: "Products" });
    await openEdit(managed, "Fan");
    expect(screen.getByRole("button", { name: "Add product" })).toBeTruthy();
    expect(
      within(managed).getByRole("button", { name: "Details: Fan" }),
    ).toBeTruthy();
    expect(
      within(managed).queryByRole("button", { name: "Mark-up: Fan" }),
    ).toBeNull();
    await openEdit(managed, "Room cleaning");
    expect(
      within(managed).getByRole("button", { name: "Cost: Room cleaning" }),
    ).toBeTruthy();
    expect(
      within(managed).queryByRole("button", { name: "Cost: Fan" }),
    ).toBeNull();
    cleanup();

    show("products", apiOf(), OWNER, "km");
    const khmer = await screen.findByRole("region", { name: "ផលិតផល" });
    expect(within(khmer).getByText("កង្ហារ")).toBeTruthy();
    expect(within(khmer).getAllByText("ឧបករណ៍").length).toBeGreaterThan(0);
  });

  it('TEST-FE-2763 (DL-381, app test 06/12/2026 bug 1) a name already used says so, not "try again"', async () => {
    const api = apiOf({
      addProduct: vi
        .fn()
        .mockRejectedValue(
          new ProductsError(
            409,
            "Another product already has this name",
            "PRODUCT_NAME_IN_USE",
          ),
        ),
    });
    show("products", api, OWNER);
    await screen.findByRole("region", { name: "Products" });
    fireEvent.click(screen.getByRole("button", { name: "Add product" }));
    const dialog = screen.getByRole("dialog", { name: "Add product" });
    change(/^Name in English/, "Room cleaning");
    change("Category", "SERVICES");
    change(/^Cost of one/, "3");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "Not saved: Another product already has this name",
    );
  });

  it("TEST-FE-1144 Add product needs a name and a Service's cost; Edit marks a product Discontinued at its version; the Owner's mark-up shows the new price and keeps it between the minimum and maximum", async () => {
    const api = apiOf();
    show("products", api, OWNER);
    const table = await screen.findByRole("region", { name: "Products" });
    fireEvent.click(screen.getByRole("button", { name: "Add product" }));
    let dialog = screen.getByRole("dialog", { name: "Add product" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    refusedAt(
      "Add product",
      "Name in English",
      /^Name in English/,
      "Enter a name of 1 to 120 letters.",
    );
    change(/^Name in English/, "Room cleaning deep");
    change("Category", "SERVICES");
    // A Service is counted in times, hours or bags and has no reorder level.
    expect(screen.queryByLabelText("Reorder level")).toBeNull();
    const units = within(screen.getByLabelText("Unit")).getAllByRole("option");
    expect(units.map((option) => option.textContent)).toEqual([
      "Time",
      "Hour",
      "Bag",
    ]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    refusedAt(
      "Add product",
      "Cost of one",
      /^Cost of one/,
      "Enter an amount above 0",
    );
    change(/^Cost of one/, "3.33");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.addProduct).toHaveBeenCalledWith("property-1", {
        name_en: "Room cleaning deep",
        name_kh: null,
        description: null,
        category_code: "SERVICES",
        measure_unit: "TIME",
        reorder_level: null,
        reorder_quantity: null,
        service_cost_usd_cents: 333,
      });
    });
    expect((await screen.findByRole("status")).textContent).toContain(
      "Room cleaning deep added.",
    );

    await openEdit(table, "Fan");
    fireEvent.click(screen.getByRole("button", { name: "Details: Fan" }));
    dialog = screen.getByRole("dialog", { name: "Edit P0001" });
    // An Item stays an Item.
    expect(
      within(screen.getByLabelText("Category"))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Furniture", "Appliances"]);
    fireEvent.click(
      screen.getByRole<HTMLInputElement>("checkbox", { name: /Discontinued/ }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.changeProduct).toHaveBeenCalledWith("property-1", FAN, {
        name_en: "Fan",
        name_kh: "កង្ហារ",
        description: null,
        category_code: "APPLIANCES",
        measure_unit: "PIECE",
        reorder_level: 2,
        reorder_quantity: 5,
        discontinued: true,
      });
    });

    await openEdit(table, "Fan");
    fireEvent.click(
      await screen.findByRole("button", { name: "Mark-up: Fan" }),
    );
    dialog = screen.getByRole("dialog", { name: "Mark-up for Fan" });
    change("Mark-up (%)", "30");
    expect(within(dialog).getByText("New price $13.00")).toBeTruthy();
    change("Maximum (%)", "25");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    refusedAt(
      "Mark-up",
      "Mark-up",
      "Mark-up (%)",
      "between the minimum and the maximum",
    );
    change("Maximum (%)", "40");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.setMarkUps).toHaveBeenCalledWith("property-1", FAN, {
        mark_up_basis_points: 3000,
        min_mark_up_basis_points: 1500,
        max_mark_up_basis_points: 4000,
      });
    });
  });

  it("TEST-FE-2211 (Property fix 9, owner 14/11/2026) a move is one row, Moved from the old place to the new one, and the details sit under the product", async () => {
    const out: Movement = {
      ...MOVEMENT,
      movement_number: "SM260005",
      kind: "TRANSFER_OUT",
      quantity: "2",
      unit_cost_usd_cents: null,
      supplier: null,
      receipt_reference: null,
    };
    const into: Movement = {
      ...out,
      kind: "TRANSFER_IN",
      quantity: "2",
      unit_id: "unit-u101",
      unit_number: "U101",
      place_item_id: BEDROOM,
      place_name_en: "Bedroom",
      place_name_kh: null,
    };
    show(
      "stock",
      apiOf({ movements: vi.fn(() => Promise.resolve([out, into, MOVEMENT])) }),
      STAFF,
    );
    const card = await screen.findByRole("region", { name: "Stock movements" });
    const rows = within(card).getAllByText("SM260005");
    expect(rows).toHaveLength(1);
    const row = rows[0]?.closest("tr");
    expect(row?.textContent).toContain("Moved");
    expect(row?.textContent).toContain("W01 · Cabinet 1 → U101 · Bedroom 1");
    // A move neither adds nor takes away, so its quantity has no sign.
    expect(row?.querySelector("td.pc-end.ui-num")?.textContent).toBe("2 Piece");
    // On an iPad the place is also a line under the product (shown there by the screen size).
    expect(row?.querySelector(".ui-mplace")?.textContent).toBe(
      "W01 · Cabinet 1 → U101 · Bedroom 1",
    );
    expect(within(card).queryByText(/never changed or removed/)).toBeNull();
    const purchase = within(card).getByText("SM260001").closest("tr");
    expect(purchase?.querySelector(".ui-subline")?.textContent).toContain(
      "$10.00 · Market · R-1",
    );
  });

  it("TEST-FE-1145 Stock movements: a New purchase puts an Item in a place with its cost; Move stock takes only what a place holds; Adjust stock is for a Manager or the Owner and needs a reason; a server refusal stays in the form", async () => {
    const api = apiOf({
      recordMovement: vi
        .fn()
        .mockResolvedValueOnce("SM260002")
        .mockRejectedValueOnce(
          new ProductsError(409, "There is not enough stock at this place"),
        )
        .mockResolvedValue("SM260004"),
    });
    show("stock", api, STAFF);
    const card = await screen.findByRole("region", { name: "Stock movements" });
    const row = within(card).getByText("SM260001").closest("tr");
    expect(row?.textContent).toContain("+3 Piece");
    expect(row?.textContent).toContain("W01 · Cabinet 1");
    expect(row?.textContent).toContain("$10.00 · Market · R-1");
    expect(screen.queryByRole("button", { name: "Adjust stock" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "New purchase" }));
    let dialog = screen.getByRole("dialog", { name: "New purchase" });
    // A discontinued product cannot be bought again; a Service has no stock.
    const choices = within(screen.getByLabelText(/^Product/))
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(choices).toEqual(["Choose", "P0001 · Fan", "P0002 · Kettle"]);
    change(/^Product/, "p-fan");
    change(/^Qty/, "1.5");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    refusedAt("New purchase", "Qty", /^Qty/, "a whole number");
    change(/^Qty/, "4");
    change(/^Put in/, "unit-w01|item-cabinet|2");
    change(/^Cost of one/, "8");
    expect(
      within(dialog).getByText(
        "The price is now $12.00. With this cost and a mark-up of 20%, it would be $9.60.",
      ),
    ).toBeTruthy();
    change("Supplier", "Market");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.recordMovement).toHaveBeenCalledWith("property-1", {
        kind: "PURCHASE",
        product_id: "p-fan",
        quantity: "4",
        from: null,
        to: { unit_id: "unit-w01", item_id: CABINET, number: 2 },
        unit_cost_usd_cents: 800,
        supplier: "Market",
        receipt_reference: null,
        reason: null,
      });
    });
    expect((await screen.findByRole("status")).textContent).toContain(
      "SM260002 saved.",
    );

    // UI standard UX-01 and UX-10 (DL-388): the buttons are in the page header, outside the
    // card, and New purchase, the filled one, is the rightmost.
    const stockActions = screen.getByRole("button", {
      name: "Move stock",
    }).parentElement;
    expect(stockActions).toHaveClass("ui-pagehead-actions");
    expect(stockActions?.closest(".ui-card")).toBeNull();
    expect(stockActions?.lastElementChild).toHaveTextContent("New purchase");
    expect(stockActions?.lastElementChild).toHaveClass("primary");
    fireEvent.click(screen.getByRole("button", { name: "Move stock" }));
    dialog = screen.getByRole("dialog", { name: "Move stock" });
    change(/^Product/, "p-fan");
    // Only the places that hold the product, with what each holds.
    expect(
      within(screen.getByLabelText(/^From/))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([
      "Choose",
      "W01 · Cabinet 1 (2 here)",
      "U101 · Bedroom 1 (1 here)",
    ]);
    change(/^Qty/, "3");
    change(/^From/, "unit-w01|item-cabinet|1");
    change(/^To/, "unit-w01|item-cabinet|1");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    refusedAt("Move stock", "To", /^To/, "Choose another place");
    change(/^To/, "unit-102|item-bedroom|1");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    refusedAt("Move stock", "Qty", /^Qty/, "There is only 2 at this place.");
    change(/^Qty/, "2");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "Not saved: There is not enough stock at this place",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    cleanup();

    show("stock", api, MANAGER);
    fireEvent.click(
      await screen.findByRole("button", { name: "Adjust stock" }),
    );
    dialog = screen.getByRole("dialog", { name: "Adjust stock" });
    change(/^Product/, "p-old");
    change(/^Qty/, "1");
    change(/^Take from/, "unit-w01|item-cabinet|1");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    refusedAt("Adjust stock", "Reason", /^Reason/, "Enter the reason.");
    change(/^Reason/, "Broken");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.recordMovement).toHaveBeenLastCalledWith("property-1", {
        kind: "ADJUSTMENT_OUT",
        product_id: "p-old",
        quantity: "1",
        from: { unit_id: "unit-w01", item_id: CABINET, number: 1 },
        to: null,
        unit_cost_usd_cents: null,
        supplier: null,
        receipt_reference: null,
        reason: "Broken",
      });
    });
  });

  it("TEST-FE-2690 (DL-371, finance fix 7) a New purchase says it adds to stock only and the money is recorded in Spending on 5010 Products bought", async () => {
    show("stock", apiOf({}), STAFF);
    await screen.findByRole("region", { name: "Stock movements" });
    fireEvent.click(screen.getByRole("button", { name: "New purchase" }));
    const dialog = screen.getByRole("dialog", { name: "New purchase" });
    expect(dialog.textContent).toContain(
      "This adds to stock only. Record the money in Spending, account 5010 Products bought.",
    );
  });

  it("TEST-FE-1146 Locations: the warehouse shows every place with what it holds, a Unit for rent only when it holds items, and Add place gives the next number", async () => {
    const api = apiOf();
    show("locations", api, MANAGER);
    // Owner 14/11/2026: the card is named by the Unit number only, with no "Not for rent".
    const warehouse = await screen.findByRole("region", { name: "W01" });
    expect(within(warehouse).queryByText("Not for rent")).toBeNull();
    const first = within(warehouse).getByText("Cabinet 1").closest("tr");
    expect(
      [...(first?.querySelectorAll("ul.ui-holds li") ?? [])].map(
        (item) => item.textContent,
      ),
    ).toEqual(["P0001 Fan × 2", "P0003 Old lamp × 2"]);
    // Products review (owner 16/11/2026): the empty places share one line at the end.
    const second = within(warehouse).getByText("Cabinet 2").closest("tr");
    expect(second?.cells[0]?.textContent).toBe("Empty");
    expect(screen.queryByText(/A Location is a Unit/)).toBeNull();
    expect(screen.getByRole("region", { name: "U101" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "U102" })).toBeNull();
    fireEvent.click(
      within(warehouse).getByRole("button", { name: "Add place: W01" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Add place to Unit W01",
    });
    expect(
      within(dialog).getByText("It will be W01 · Cabinet 3."),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.addPlace).toHaveBeenCalledWith(
        "property-1",
        "unit-w01",
        CABINET,
      );
    });
    expect((await screen.findByRole("status")).textContent).toContain(
      "W01 · Cabinet 3 added.",
    );
    cleanup();
    show("locations", apiOf(), STAFF);
    await screen.findByRole("region", { name: "W01" });
    expect(screen.queryByRole("button", { name: /Add place/ })).toBeNull();
  });

  it("TEST-FE-1147 the price helpers round up to the step and quantities follow the unit", () => {
    expect(priceFor(1000, 2000, 10)).toBe(1200);
    expect(priceFor(1050, 2000, 10)).toBe(1260);
    expect(priceFor(333, 2000, 10)).toBe(400);
    expect(priceFor(800, 3000, 10)).toBe(1040);
    expect(quantityFromText("2", "PIECE")).toBe("2");
    expect(quantityFromText("2.5", "PIECE")).toBeNull();
    expect(quantityFromText("2.5", "METRE")).toBe("2.5");
    expect(quantityFromText("0", "METRE")).toBeNull();
    expect(quantityFromText("1.2345", "KILOGRAM")).toBeNull();
  });

  it('TEST-FE-1947 (owner 12/11/2026: "check all card is link to correct place") a row above the Products list shows every product or only the ones low on stock and still sold, with a count each; "?show=low" opens the list on Low stock, and the choice is kept in the address', async () => {
    const names = () =>
      screen
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.querySelector("b")?.textContent);
    // A product that is low but no longer sold is not counted, as on Home.
    const gone = product({
      product_id: "p-gone",
      sku: "P0005",
      name_en: "Gone bulb",
      name_kh: null,
      low_stock: true,
      discontinued: true,
    });
    const catalogue = { ...CATALOGUE, products: [...CATALOGUE.products, gone] };
    window.history.replaceState(null, "", "#/products?show=low");
    show(
      "products",
      apiOf({ catalogue: vi.fn(() => Promise.resolve(catalogue)) }),
      STAFF,
    );
    const table = await screen.findByRole("region", { name: "Products" });
    const low = await within(table).findByRole("button", {
      name: "Low stock 1",
      pressed: true,
    });
    const all = within(table).getByRole("button", { name: "All 5" });
    expect(names()).toEqual(["Kettle"]);

    fireEvent.click(all);
    expect(all.getAttribute("aria-pressed")).toBe("true");
    expect(names()).toHaveLength(5);
    expect(window.location.hash).toBe("#/products");
    fireEvent.click(low);
    expect(names()).toEqual(["Kettle"]);
    expect(window.location.hash).toBe("#/products?show=low");
    cleanup();

    // Nothing low: the list says so; with no product at all there is no row to choose from.
    const fine = { ...CATALOGUE, products: [FAN] };
    show(
      "products",
      apiOf({ catalogue: vi.fn(() => Promise.resolve(fine)) }),
      STAFF,
    );
    expect(await screen.findByText("No product is low on stock.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Low stock 0" })).toBeTruthy();
    cleanup();
    window.history.replaceState(null, "", "#/products");
    show(
      "products",
      apiOf({
        catalogue: vi.fn(() => Promise.resolve({ ...CATALOGUE, products: [] })),
      }),
      STAFF,
    );
    await screen.findByRole("region", { name: "Products" });
    expect(screen.queryByRole("button", { name: /^Low stock/ })).toBeNull();
  });
});

describe("The message about a wrong box is at its box (UX-46, T87)", () => {
  const WHOLE = "Enter a whole number, like 2.";
  const MONEY = "Enter an amount above 0, like 12.50.";
  const PERCENT = "Enter a percent, like 20.";
  const RANGE = "The mark-up is between the minimum and the maximum.";
  const QTY_WHOLE = "Enter a quantity above 0 (a whole number).";
  const QTY_PART = "Enter a quantity above 0 (up to 3 decimals).";
  const NOT_SAVED = "Not saved: Made-up refusal";
  const LEVEL_HELP =
    "Low stock shows when the stock is at this level or below.";
  const COST_HELP =
    "A Service's cost is entered by a Manager or the Owner. The app sets the price from it.";

  const CABLE = product({
    product_id: "p-cable",
    sku: "P0006",
    name_en: "Cable",
    name_kh: null,
    measure_unit: "METRE",
    stock: "2.5",
  });
  const CABINET_1 = "unit-w01|item-cabinet|1";
  const CABINET_2 = "unit-w01|item-cabinet|2";
  const U101 = "unit-101|item-bedroom|1";
  const U102 = "unit-102|item-bedroom|1";
  const stockLine = (item: Product, quantity: string) => ({
    product_id: item.product_id,
    sku: item.sku,
    name_en: item.name_en,
    measure_unit: item.measure_unit,
    quantity,
  });
  /** Fan: 2 in Cabinet 1, 1 in U101 and 4 in U102. Cable: 2.5 metres in Cabinet 1. */
  const PLACES: Locations = {
    ...LOCATIONS,
    places: LOCATIONS.places.map((place) =>
      place.unit_id === "unit-102"
        ? { ...place, stock: [stockLine(FAN, "4")] }
        : place.unit_id === "unit-w01" && place.number === 1
          ? { ...place, stock: [...place.stock, stockLine(CABLE, "2.5")] }
          : place,
    ),
  };

  /** A server that refuses every save with the same words. */
  function refusingApi(): ProductsApi {
    const refuse = () =>
      Promise.reject(new ProductsError(409, "Made-up refusal"));
    return apiOf({
      catalogue: vi.fn(() =>
        Promise.resolve({
          ...CATALOGUE,
          products: [...CATALOGUE.products, CABLE],
        }),
      ),
      locations: vi.fn(() => Promise.resolve(PLACES)),
      addProduct: vi.fn(refuse),
      changeProduct: vi.fn(refuse),
      setMarkUps: vi.fn(refuse),
      setServiceCost: vi.fn(refuse),
      recordMovement: vi.fn(refuse),
    });
  }

  /** The page with the two rules that App draws once for every form. */
  function AsInApp({ children }: { children: ReactNode }) {
    useFocusAfterRefusedForm();
    return (
      <>
        {children}
        <ErrorSummaries language="en" />
      </>
    );
  }

  const tick = () =>
    act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });

  const dialog = () => screen.getByRole("dialog");

  const type = (label: string | RegExp, value: string) => {
    fireEvent.change(within(dialog()).getByLabelText(label), {
      target: { value },
    });
  };

  /** Presses Save as a person does: the cursor is on it first. */
  const press = async () => {
    const button = within(dialog()).getByRole("button", { name: "Save" });
    button.focus();
    fireEvent.click(button);
    await tick();
  };

  /** Where the cursor is, in words for a failure. */
  const cursor = () => {
    const at = document.activeElement;
    if (at instanceof HTMLButtonElement)
      return `the button "${at.textContent}"`;
    return at === null || at.id === ""
      ? "no box"
      : `the box with the id ${at.id}`;
  };

  /** The mark of one box and the message it points to in its own field; null for a right box. */
  const look = (
    form: string,
    name: string,
    label: string | RegExp,
    moment: string,
    message: string | null,
  ) => {
    const box = within(dialog()).getByLabelText(label);
    const marked = box.getAttribute("aria-invalid") === "true";
    expect
      .soft(
        marked,
        `${form}: the ${name} box is ${marked ? "" : "not "}marked aria-invalid ${moment}`,
      )
      .toBe(message !== null);
    const said = messageAt(box);
    expect
      .soft(
        said,
        `${form}: the message that the ${name} box points to in its own field is "${said}" ${moment}`,
      )
      .toBe(message ?? "");
  };

  /** The message outside every field, at the foot of the form; "" when there is none. */
  const foot = () =>
    Array.from(
      dialog().querySelectorAll<HTMLElement>('[role="alert"], .ui-error'),
    )
      .filter((one) => one.closest(".ui-field") === null)
      .map((one) => one.textContent)
      .join(" ");

  const footSays = (form: string, moment: string, words: string) => {
    const said = foot();
    expect
      .soft(said, `${form}: the foot of the form says "${said}" ${moment}`)
      .toBe(words);
  };

  const cursorOn = (
    form: string,
    name: string,
    label: string | RegExp,
    moment: string,
  ) => {
    expect
      .soft(
        document.activeElement === within(dialog()).getByLabelText(label),
        `${form}: the cursor is on ${cursor()}, not on the ${name} box, ${moment}`,
      )
      .toBe(true);
  };

  const openPage = (tab: ProductsTab, api: ProductsApi) => {
    cleanup();
    render(
      <AsInApp>
        <ProductsPage
          active
          api={api}
          capabilities={OWNER}
          language="en"
          propertyId="property-1"
          tab={tab}
        />
      </AsInApp>,
    );
    return screen.findByRole("region", {
      name: tab === "products" ? "Products" : "Stock movements",
    });
  };
  const openAdd = async (api: ProductsApi) => {
    await openPage("products", api);
    fireEvent.click(screen.getByRole("button", { name: "Add product" }));
    type(/^Name in English/, "Made-up product");
  };
  const openService = async (api: ProductsApi) => {
    await openAdd(api);
    type("Category", "SERVICES");
  };
  const openRow = async (api: ProductsApi, name: string, button: string) => {
    const table = await openPage("products", api);
    await openEdit(table, name);
    fireEvent.click(screen.getByRole("button", { name: `${button}: ${name}` }));
  };
  const openDetails = (api: ProductsApi) => openRow(api, "Fan", "Details");
  const openMarkUp = (api: ProductsApi) => openRow(api, "Fan", "Mark-up");
  const openStock = async (api: ProductsApi, button: string) => {
    await openPage("stock", api);
    fireEvent.click(screen.getByRole("button", { name: button }));
  };
  const openPurchase = async (api: ProductsApi) => {
    await openStock(api, "New purchase");
    type(/^Product/, "p-fan");
    type(/^Qty/, "4");
    type(/^Put in/, CABINET_2);
    type(/^Cost of one/, "8");
  };
  const openMove = async (api: ProductsApi) => {
    await openStock(api, "Move stock");
    type(/^Product/, "p-fan");
    type(/^From/, CABINET_1);
    type(/^To/, CABINET_2);
  };
  const openTakeAway = async (api: ProductsApi) => {
    await openStock(api, "Adjust stock");
    type(/^Product/, "p-fan");
    type(/^Take from/, CABINET_1);
    type(/^Reason/, "Made-up reason");
  };
  const openPutBack = async (api: ProductsApi) => {
    await openStock(api, "Adjust stock");
    fireEvent.click(within(dialog()).getByLabelText(/^Add to stock/));
    type(/^Product/, "p-fan");
    type(/^Put in/, CABINET_1);
    type(/^Reason/, "Made-up reason");
  };

  it("TEST-FE-2924 (UX-46) a wrong amount, percent, quantity or reorder number in the Products and Stock dialogs is marked at its own box with its message under it and the cursor on the first wrong box, the mark goes as soon as the box is right, and an older message at the foot does not come back", async () => {
    interface WrongBox {
      form: string;
      name: string;
      label: string | RegExp;
      message: string;
      /** The help text under the box, which stays described after the message. */
      help?: string;
      wrong: readonly [string, string];
      right: string;
      /** What the server gets for the right value. */
      value: unknown;
      /** Opens the form with every other box right. */
      open: (api: ProductsApi) => Promise<void>;
      /** The value of this box in every request that was sent. */
      sent: (api: ProductsApi) => unknown[];
    }
    const added = (api: ProductsApi) =>
      vi.mocked(api.addProduct).mock.calls.map(([, body]) => body);
    const changed = (api: ProductsApi) =>
      vi.mocked(api.changeProduct).mock.calls.map(([, , body]) => body);
    const markUps = (api: ProductsApi) =>
      vi.mocked(api.setMarkUps).mock.calls.map(([, , body]) => body);
    const moved = (api: ProductsApi) =>
      vi.mocked(api.recordMovement).mock.calls.map(([, body]) => body);
    const quantities = (api: ProductsApi) =>
      moved(api).map((body) => body.quantity);
    const level = {
      name: "Reorder level",
      label: "Reorder level",
      message: WHOLE,
      help: LEVEL_HELP,
      wrong: ["1.5", "2,5"],
      right: "4",
      value: 4,
    } as const;
    const reorder = {
      name: "Reorder quantity",
      label: "Reorder quantity",
      message: WHOLE,
      wrong: ["0", "1.5"],
      right: "6",
      value: 6,
    } as const;
    const cost = {
      name: "Cost of one",
      label: /^Cost of one/,
      message: MONEY,
      wrong: ["12,5", "1.250"],
      right: "12,50",
      value: 1_250,
    } as const;
    const percentBox = {
      message: PERCENT,
      wrong: ["12,5", "1,250"],
    } as const;
    const quantity = {
      name: "Qty",
      label: /^Qty/,
      message: QTY_WHOLE,
      wrong: ["1.5", "0"],
      right: "2",
      value: "2",
    } as const;
    const tooMany = {
      ...quantity,
      message: "There is only 2 at this place.",
      wrong: ["3", "5"],
    } as const;
    const boxes: readonly WrongBox[] = [
      {
        ...level,
        form: "Add product",
        open: openAdd,
        sent: (api) => added(api).map((body) => body.reorder_level),
      },
      {
        ...reorder,
        form: "Add product",
        open: openAdd,
        sent: (api) => added(api).map((body) => body.reorder_quantity),
      },
      {
        ...cost,
        form: "Add product",
        help: COST_HELP,
        open: openService,
        sent: (api) => added(api).map((body) => body.service_cost_usd_cents),
      },
      {
        ...level,
        form: "Edit product",
        open: openDetails,
        sent: (api) => changed(api).map((body) => body.reorder_level),
      },
      {
        ...reorder,
        form: "Edit product",
        open: openDetails,
        sent: (api) => changed(api).map((body) => body.reorder_quantity),
      },
      {
        ...cost,
        form: "Cost of a Service",
        help: COST_HELP,
        open: (api) => openRow(api, "Room cleaning", "Cost"),
        sent: (api) =>
          vi.mocked(api.setServiceCost).mock.calls.map(([, , cents]) => cents),
      },
      {
        ...percentBox,
        form: "Mark-up",
        name: "Mark-up",
        label: "Mark-up (%)",
        right: "25",
        value: 2_500,
        open: openMarkUp,
        sent: (api) => markUps(api).map((body) => body.mark_up_basis_points),
      },
      {
        ...percentBox,
        form: "Mark-up",
        name: "Minimum",
        label: "Minimum (%)",
        right: "10",
        value: 1_000,
        open: openMarkUp,
        sent: (api) =>
          markUps(api).map((body) => body.min_mark_up_basis_points),
      },
      {
        ...percentBox,
        form: "Mark-up",
        name: "Maximum",
        label: "Maximum (%)",
        help: "Leave empty for no maximum.",
        right: "40",
        value: 4_000,
        open: openMarkUp,
        sent: (api) =>
          markUps(api).map((body) => body.max_mark_up_basis_points),
      },
      {
        ...quantity,
        form: "New purchase",
        open: openPurchase,
        sent: quantities,
      },
      {
        ...cost,
        form: "New purchase",
        open: openPurchase,
        sent: (api) => moved(api).map((body) => body.unit_cost_usd_cents),
      },
      { ...quantity, form: "Move stock", open: openMove, sent: quantities },
      { ...tooMany, form: "Move stock", open: openMove, sent: quantities },
      {
        ...quantity,
        form: "Adjust stock, take out",
        open: openTakeAway,
        sent: quantities,
      },
      {
        ...tooMany,
        form: "Adjust stock, take out",
        open: openTakeAway,
        sent: quantities,
      },
      {
        ...quantity,
        form: "Adjust stock, add",
        open: openPutBack,
        sent: quantities,
      },
    ];

    for (const one of boxes) {
      const { form, name, label, message, help, right, value, open, sent } =
        one;
      const [first, second] = one.wrong;
      const api = refusingApi();
      await open(api);
      type(label, first);
      look(form, name, label, `with "${first}" typed, before the press`, null);

      const after = `after "${first}"`;
      await press();
      look(form, name, label, after, message);
      footSays(form, after, "");
      cursorOn(form, name, label, after);
      const box = within(dialog()).getByLabelText(label);
      const texts = describedBy(box);
      expect
        .soft(
          texts,
          `${form}: the ${name} box is described by "${texts.join('", "')}" ${after}, not by its message first and then its help text`,
        )
        .toEqual(help === undefined ? [message] : [message, help]);
      expect
        .soft(
          box.closest(".ui-field")?.querySelector('[role="alert"]') ?? null,
          `${form}: the message at the ${name} box is an alert too, so it is read twice, ${after}`,
        )
        .toBeNull();
      expect
        .soft(sent(api), `${form}: "${first}" in the ${name} box was sent`)
        .toEqual([]);

      type(label, second);
      look(
        form,
        name,
        label,
        `after "${first}" was changed to "${second}"`,
        message,
      );
      type(label, right);
      look(
        form,
        name,
        label,
        `after it was changed to "${right}", without a press`,
        null,
      );
      type(label, first);
      look(
        form,
        name,
        label,
        `with "${first}" typed again, before a press`,
        null,
      );

      // The next press sends the right value, and this server refuses it.
      type(label, right);
      await press();
      await waitFor(() => {
        expect(
          sent(api),
          `${form}: what was sent for "${right}" in the ${name} box`,
        ).toEqual([value]);
        expect(foot(), `${form}: the server's refusal at the foot`).toBe(
          NOT_SAVED,
        );
      });

      // A press refused for the box empties the foot, and typing does not bring the old message back.
      const later = `after the server refused a save and then "${first}" was refused`;
      type(label, first);
      await press();
      look(form, name, label, later, message);
      footSays(form, later, "");
      type(label, right);
      const typed = `after the server refused a save, "${first}" was refused and "${right}" was typed`;
      look(form, name, label, typed, null);
      footSays(form, typed, "");
      await press();
      await waitFor(() => {
        expect(
          sent(api),
          `${form}: what was sent for "${right}" in the ${name} box, the second time`,
        ).toEqual([value, value]);
        expect(foot(), `${form}: the server's second refusal at the foot`).toBe(
          NOT_SAVED,
        );
      });
    }

    // Add product: both reorder boxes are marked in one press.
    const LEVEL = "Reorder level";
    const REORDER = "Reorder quantity";
    const add = refusingApi();
    await openAdd(add);
    type(LEVEL, "1.5");
    type(REORDER, "0");
    await press();
    const bothReorder = 'after "1.5" and "0" in one press';
    look("Add product", LEVEL, LEVEL, bothReorder, WHOLE);
    look("Add product", REORDER, REORDER, bothReorder, WHOLE);
    footSays("Add product", bothReorder, "");
    cursorOn("Add product", LEVEL, LEVEL, bothReorder);
    type(LEVEL, "2");
    const oneReorder = "after only the Reorder level was put right";
    look("Add product", LEVEL, LEVEL, oneReorder, null);
    look("Add product", REORDER, REORDER, oneReorder, WHOLE);
    // A Service has no reorder boxes. Back on an Item the box is new, and only a press sets a mark.
    type("Category", "SERVICES");
    const asService = "after the category was changed to a Service";
    look("Add product", "Cost of one", /^Cost of one/, asService, null);
    type("Category", "FURNITURE");
    const asItem = "after the category was changed to a Service and back";
    look("Add product", REORDER, REORDER, asItem, null);
    expect(added(add)).toEqual([]);

    // Mark-up: every wrong percent is marked in one press, then the mark-up against its limits.
    const markUp = refusingApi();
    await openMarkUp(markUp);
    const percents = (
      moment: string,
      expected: Record<"Mark-up" | "Minimum" | "Maximum", string | null>,
    ) => {
      for (const name of ["Mark-up", "Minimum", "Maximum"] as const)
        look("Mark-up", name, `${name} (%)`, moment, expected[name]);
    };
    const NONE = { "Mark-up": null, Minimum: null, Maximum: null };
    const OUTSIDE = { ...NONE, "Mark-up": RANGE };
    for (const label of ["Mark-up (%)", "Minimum (%)", "Maximum (%)"])
      type(label, "12,5");
    await press();
    const allThree = 'after "12,5" in all three in one press';
    percents(allThree, {
      "Mark-up": PERCENT,
      Minimum: PERCENT,
      Maximum: PERCENT,
    });
    cursorOn("Mark-up", "Mark-up", "Mark-up (%)", allThree);
    type("Mark-up (%)", "10");
    type("Minimum (%)", "15");
    await press();
    percents('after 10 with a minimum of 15 and a maximum of "12,5"', {
      ...NONE,
      Maximum: PERCENT,
    });
    type("Mark-up (%)", "30");
    type("Maximum (%)", "25");
    percents("with 30 over a maximum of 25, before the press", NONE);
    await press();
    const over = "after 30 with a maximum of 25";
    percents(over, OUTSIDE);
    footSays("Mark-up", over, "");
    cursorOn("Mark-up", "Mark-up", "Mark-up (%)", over);
    type("Maximum (%)", "28");
    percents("after the maximum was changed from 25 to 28", OUTSIDE);
    type("Maximum (%)", "12,5");
    percents('after the maximum was changed to "12,5"', OUTSIDE);
    type("Maximum (%)", "");
    percents("after the maximum was emptied", NONE);
    type("Maximum (%)", "25");
    percents("with the maximum at 25 again, before a press", NONE);
    await press();
    type("Mark-up (%)", "12,5");
    percents('after the mark-up was changed from 30 to "12,5"', {
      ...NONE,
      "Mark-up": PERCENT,
    });
    type("Mark-up (%)", "20");
    percents("after the mark-up was changed to 20", NONE);
    expect(markUps(markUp)).toEqual([]);

    // New purchase: Qty and Cost of one are marked in one press that also has no place.
    const buy = refusingApi();
    const atQty = (form: string, moment: string, message: string | null) => {
      look(form, "Qty", /^Qty/, moment, message);
    };
    const atCost = (moment: string, message: string | null) => {
      look("New purchase", "Cost of one", /^Cost of one/, moment, message);
    };
    await openStock(buy, "New purchase");
    type(/^Product/, "p-fan");
    type(/^Qty/, "1.5");
    type(/^Cost of one/, "12,5");
    await press();
    const bothBuy = 'after "1.5" and "12,5" in one press with no place';
    atQty("New purchase", bothBuy, QTY_WHOLE);
    atCost(bothBuy, MONEY);
    footSays("New purchase", bothBuy, "");
    cursorOn("New purchase", "Qty", /^Qty/, bothBuy);
    type(/^Qty/, "4");
    atQty("New purchase", "after only the Qty was put right", null);
    atCost("after only the Qty was put right", MONEY);
    type(/^Cost of one/, "8");
    await press();
    const noPlace = "after a press with no place";
    atQty("New purchase", noPlace, null);
    atCost(noPlace, null);
    look("New purchase", "Put in", /^Put in/, noPlace, "Choose a place.");
    footSays("New purchase", noPlace, "");
    cursorOn("New purchase", "Put in", /^Put in/, noPlace);
    // Qty is judged by the unit of the chosen product.
    type(/^Qty/, "1.5");
    await press();
    const pieces = 'after "1.5" pieces, with the place still missing';
    atQty("New purchase", pieces, QTY_WHOLE);
    footSays("New purchase", pieces, "");
    type(/^Product/, "p-cable");
    atQty("New purchase", "after a product in metres was chosen", null);
    type(/^Product/, "p-fan");
    atQty(
      "New purchase",
      "after a product in pieces was chosen again, before a press",
      null,
    );
    await press();
    type(/^Product/, "");
    atQty("New purchase", "after the product was set back to Choose", null);
    await press();
    const noProduct = "after a press with no product";
    atQty("New purchase", noProduct, null);
    look("New purchase", "Product", /^Product/, noProduct, "Choose a product.");
    footSays("New purchase", noProduct, "");
    type(/^Product/, "p-fan");
    type(/^Qty/, "0");
    await press();
    type(/^Product/, "p-cable");
    atQty(
      "New purchase",
      'after "0" pieces, when a product in metres was chosen',
      QTY_PART,
    );
    expect(moved(buy)).toEqual([]);

    // Move stock: Qty against what the chosen place holds.
    const move = refusingApi();
    await openMove(move);
    type(/^Qty/, "3");
    await press();
    atQty(
      "Move stock",
      "after 3 from a place with 2",
      "There is only 2 at this place.",
    );
    type(/^From/, U101);
    atQty(
      "Move stock",
      "after a place with 1 was chosen",
      "There is only 1 at this place.",
    );
    type(/^From/, U102);
    atQty("Move stock", "after a place with 4 was chosen", null);
    type(/^From/, CABINET_1);
    atQty(
      "Move stock",
      "after the place with 2 was chosen again, before a press",
      null,
    );
    await press();
    type(/^Product/, "p-cable");
    atQty(
      "Move stock",
      "after another product was chosen, which empties From",
      null,
    );
    type(/^Product/, "p-fan");
    type(/^From/, CABINET_1);
    type(/^Qty/, "1.5");
    await press();
    atQty("Move stock", 'after "1.5" pieces', QTY_WHOLE);
    type(/^Qty/, "3");
    atQty(
      "Move stock",
      'after "1.5" was changed to 3 from a place with 2',
      "There is only 2 at this place.",
    );
    type(/^Qty/, "1");
    atQty("Move stock", "after it was changed to 1", null);
    expect(moved(move)).toEqual([]);
  });

  it("TEST-FE-2930 (UX-46) a missing name, product, place or reason in the Products and Stock dialogs is marked at its own box with its message under it and the cursor on the first wrong box, in the same press as a wrong number, the foot stays empty, and the mark goes as soon as the box is right", async () => {
    const NAME = "Enter a name of 1 to 120 letters.";
    const PRODUCT = "Choose a product.";
    const PLACE = "Choose a place.";
    const SAME = "Choose another place to move to.";
    const REASON = "Enter the reason.";
    const ONLY_2 = "There is only 2 at this place.";
    const BOXES = {
      "Name in English": /^Name in English/,
      "Reorder level": /^Reorder level/,
      "Reorder quantity": /^Reorder quantity/,
      Product: /^Product/,
      Qty: /^Qty/,
      From: /^From/,
      To: /^To/,
      "Take from": /^Take from/,
      "Put in": /^Put in/,
      "Cost of one": /^Cost of one/,
      Reason: /^Reason/,
    } as const;
    type Box = keyof typeof BOXES;
    interface Wrong {
      value: string;
      /** What is wrong, in words for a failure. */
      words: string;
      message: string;
    }
    interface RequiredBox {
      form: string;
      name: Box;
      wrong: readonly [Wrong, ...Wrong[]];
      right: string;
      /** Puts right what a change of this box empties. */
      rest?: () => void;
      /** What the server gets for the right value. */
      value: unknown;
      /** Opens the form with every box right. */
      open: (api: ProductsApi) => Promise<void>;
      /** The value of this box in every request that was sent. */
      sent: (api: ProductsApi) => unknown[];
    }
    const added = (api: ProductsApi) =>
      vi.mocked(api.addProduct).mock.calls.map(([, body]) => body);
    const changed = (api: ProductsApi) =>
      vi.mocked(api.changeProduct).mock.calls.map(([, , body]) => body);
    const moved = (api: ProductsApi) =>
      vi.mocked(api.recordMovement).mock.calls.map(([, body]) => body);
    const withOne =
      (open: (api: ProductsApi) => Promise<void>) =>
      async (api: ProductsApi) => {
        await open(api);
        type(BOXES.Qty, "1");
      };
    const openMoveOne = withOne(openMove);
    const openTakeOne = withOne(openTakeAway);
    const openPutOne = withOne(openPutBack);

    const nameBox = {
      name: "Name in English",
      wrong: [
        { value: "", words: "no name", message: NAME },
        {
          value: "a".repeat(121),
          words: "a name of 121 letters",
          message: NAME,
        },
      ],
    } as const;
    const productBox = {
      name: "Product",
      wrong: [{ value: "", words: "no product", message: PRODUCT }],
      right: "p-fan",
      value: "p-fan",
      sent: (api: ProductsApi) => moved(api).map((body) => body.product_id),
    } as const;
    const noPlace = { value: "", words: "no place", message: PLACE } as const;
    const fromBox = {
      wrong: [noPlace],
      right: CABINET_1,
      value: { unit_id: "unit-w01", item_id: CABINET, number: 1 },
      sent: (api: ProductsApi) => moved(api).map((body) => body.from),
    } as const;
    const toBox = {
      wrong: [noPlace],
      right: CABINET_2,
      value: { unit_id: "unit-w01", item_id: CABINET, number: 2 },
      sent: (api: ProductsApi) => moved(api).map((body) => body.to),
    } as const;
    const reasonBox = {
      name: "Reason",
      wrong: [
        { value: "", words: "no reason", message: REASON },
        { value: "   ", words: "a reason of only spaces", message: REASON },
      ],
      right: "Made-up reason",
      value: "Made-up reason",
      sent: (api: ProductsApi) => moved(api).map((body) => body.reason),
    } as const;
    const boxes: readonly RequiredBox[] = [
      {
        ...nameBox,
        form: "Add product",
        right: "Made-up product",
        value: "Made-up product",
        open: openAdd,
        sent: (api) => added(api).map((body) => body.name_en),
      },
      {
        ...nameBox,
        form: "Edit product",
        right: "Fan",
        value: "Fan",
        open: openDetails,
        sent: (api) => changed(api).map((body) => body.name_en),
      },
      { ...productBox, form: "New purchase", open: openPurchase },
      { ...toBox, form: "New purchase", name: "Put in", open: openPurchase },
      {
        ...productBox,
        form: "Move stock",
        rest: () => {
          type(BOXES.From, CABINET_1);
        },
        open: openMoveOne,
      },
      { ...fromBox, form: "Move stock", name: "From", open: openMoveOne },
      {
        ...toBox,
        form: "Move stock",
        name: "To",
        wrong: [
          noPlace,
          {
            value: CABINET_1,
            words: "the same place in From and To",
            message: SAME,
          },
        ],
        open: openMoveOne,
      },
      {
        ...productBox,
        form: "Adjust stock, take out",
        rest: () => {
          type(BOXES["Take from"], CABINET_1);
        },
        open: openTakeOne,
      },
      {
        ...fromBox,
        form: "Adjust stock, take out",
        name: "Take from",
        open: openTakeOne,
      },
      { ...reasonBox, form: "Adjust stock, take out", open: openTakeOne },
      { ...productBox, form: "Adjust stock, add", open: openPutOne },
      {
        ...toBox,
        form: "Adjust stock, add",
        name: "Put in",
        open: openPutOne,
      },
      { ...reasonBox, form: "Adjust stock, add", open: openPutOne },
    ];

    for (const one of boxes) {
      const { form, name, wrong, right, rest, value, open, sent } = one;
      const label = BOXES[name];
      const putRight = () => {
        type(label, right);
        rest?.();
      };
      const api = refusingApi();
      await open(api);
      for (const { value: typed, words, message } of wrong) {
        type(label, typed);
        look(form, name, label, `with ${words}, before the press`, null);
        await press();
        const after = `after a press with ${words}`;
        look(form, name, label, after, message);
        footSays(form, after, "");
        cursorOn(form, name, label, after);
        const box = within(dialog()).getByLabelText(label);
        const texts = describedBy(box);
        expect
          .soft(
            texts,
            `${form}: the ${name} box is described by "${texts.join('", "')}" ${after}, not by its message`,
          )
          .toEqual([message]);
        expect
          .soft(
            box.closest(".ui-field")?.querySelector('[role="alert"]') ?? null,
            `${form}: the message at the ${name} box is an alert too, so it is read twice, ${after}`,
          )
          .toBeNull();
        expect
          .soft(sent(api), `${form}: a form with ${words} was sent`)
          .toEqual([]);
        putRight();
        look(
          form,
          name,
          label,
          `after ${words} was put right, without a press`,
          null,
        );
      }

      // The next press sends the right value, and this server refuses it.
      const [first] = wrong;
      type(label, first.value);
      look(
        form,
        name,
        label,
        `with ${first.words} again, before a press`,
        null,
      );
      putRight();
      await press();
      await waitFor(() => {
        expect(sent(api), `${form}: what was sent for the ${name} box`).toEqual(
          [value],
        );
        expect(foot(), `${form}: the server's refusal at the foot`).toBe(
          NOT_SAVED,
        );
      });

      // A press refused for the box empties the foot, and the old message does not come back.
      type(label, first.value);
      await press();
      const later = `after the server refused a save and then a press with ${first.words}`;
      look(form, name, label, later, first.message);
      footSays(form, later, "");
      putRight();
      const fixed = `after the server refused a save and then ${first.words} was refused and put right`;
      look(form, name, label, fixed, null);
      footSays(form, fixed, "");
    }

    const marks = (
      form: string,
      moment: string,
      expected: readonly (readonly [Box, string | null])[],
    ) => {
      for (const [name, message] of expected)
        look(form, name, BOXES[name], moment, message);
    };
    /** What one refused press shows: the marks, an empty foot and the cursor on the first one. */
    const refused = (
      form: string,
      moment: string,
      first: Box,
      expected: readonly (readonly [Box, string | null])[],
    ) => {
      marks(form, moment, expected);
      footSays(form, moment, "");
      cursorOn(form, first, BOXES[first], moment);
    };

    // Add product: the name and the wrong numbers are marked in one press.
    const add = refusingApi();
    await openAdd(add);
    type(BOXES["Name in English"], "");
    type(BOXES["Reorder level"], "1.5");
    type(BOXES["Reorder quantity"], "0");
    await press();
    refused(
      "Add product",
      'after a press with no name, "1.5" and "0"',
      "Name in English",
      [
        ["Name in English", NAME],
        ["Reorder level", WHOLE],
        ["Reorder quantity", WHOLE],
      ],
    );
    type("Category", "SERVICES");
    marks("Add product", "after the category was changed to a Service", [
      ["Name in English", NAME],
      ["Cost of one", null],
    ]);
    await press();
    refused(
      "Add product",
      "after a press on a Service with no name and no cost",
      "Name in English",
      [
        ["Name in English", NAME],
        ["Cost of one", MONEY],
      ],
    );
    type("Category", "FURNITURE");
    marks("Add product", "after the category was changed back to an Item", [
      ["Name in English", NAME],
      ["Reorder level", null],
      ["Reorder quantity", null],
    ]);
    expect(added(add)).toEqual([]);

    // Edit product: the same.
    const edit = refusingApi();
    await openDetails(edit);
    type(BOXES["Name in English"], "");
    type(BOXES["Reorder level"], "1.5");
    await press();
    refused(
      "Edit product",
      'after a press with no name and "1.5"',
      "Name in English",
      [
        ["Name in English", NAME],
        ["Reorder level", WHOLE],
        ["Reorder quantity", null],
      ],
    );
    expect(changed(edit)).toEqual([]);

    // New purchase: every required box is marked in one press, also Qty with no product.
    const BUY = "New purchase";
    const buy = refusingApi();
    await openStock(buy, BUY);
    await press();
    refused(BUY, "after a press with nothing filled in", "Product", [
      ["Product", PRODUCT],
      ["Qty", QTY_WHOLE],
      ["Put in", PLACE],
      ["Cost of one", MONEY],
    ]);
    // The words at Qty follow the unit of the chosen product.
    type(BOXES.Product, "p-cable");
    marks(BUY, "after a product in metres was chosen", [
      ["Product", null],
      ["Qty", QTY_PART],
      ["Put in", PLACE],
      ["Cost of one", MONEY],
    ]);
    type(BOXES.Product, "p-fan");
    marks(BUY, "after a product in pieces was chosen", [["Qty", QTY_WHOLE]]);
    type(BOXES.Product, "");
    for (const typed of ["0", "abc"]) {
      type(BOXES.Qty, typed);
      await press();
      refused(BUY, `after a press with "${typed}" and no product`, "Product", [
        ["Product", PRODUCT],
        ["Qty", QTY_WHOLE],
      ]);
    }
    // "1.5" is right for some units, so it is judged only when the product is known.
    type(BOXES.Qty, "1.5");
    await press();
    refused(BUY, 'after a press with "1.5" and no product', "Product", [
      ["Product", PRODUCT],
      ["Qty", null],
    ]);
    type(BOXES.Product, "p-fan");
    marks(BUY, 'after "1.5" and then a product in pieces, before a press', [
      ["Product", null],
      ["Qty", null],
    ]);
    await press();
    refused(BUY, 'after a press with "1.5" pieces and no place', "Qty", [
      ["Product", null],
      ["Qty", QTY_WHOLE],
      ["Put in", PLACE],
    ]);
    expect(moved(buy)).toEqual([]);

    // Move stock: From and To together, and Qty against what From holds.
    const MOVE = "Move stock";
    const move = refusingApi();
    await openStock(move, MOVE);
    await press();
    refused(MOVE, "after a press with nothing filled in", "Product", [
      ["Product", PRODUCT],
      ["Qty", QTY_WHOLE],
      ["From", PLACE],
      ["To", PLACE],
      ["Reason", null],
    ]);
    type(BOXES.Product, "p-fan");
    type(BOXES.Qty, "3");
    marks(MOVE, "after only the product and the Qty were put right", [
      ["Product", null],
      ["Qty", null],
      ["From", PLACE],
      ["To", PLACE],
    ]);
    type(BOXES.From, CABINET_1);
    type(BOXES.To, CABINET_1);
    marks(MOVE, "after To had no place and got the place of From", [
      ["From", null],
      ["To", SAME],
    ]);
    await press();
    refused(
      MOVE,
      "after a press with 3 from a place with 2, to the same place",
      "Qty",
      [
        ["Qty", ONLY_2],
        ["From", null],
        ["To", SAME],
      ],
    );
    type(BOXES.From, U102);
    marks(MOVE, "after another place, with 4, was chosen in From", [
      ["Qty", null],
      ["From", null],
      ["To", null],
    ]);
    type(BOXES.From, CABINET_1);
    type(BOXES.To, "");
    await press();
    refused(
      MOVE,
      "after a press with 3 from a place with 2 and no place in To",
      "Qty",
      [
        ["Qty", ONLY_2],
        ["From", null],
        ["To", PLACE],
      ],
    );
    type(BOXES.Qty, "1");
    type(BOXES.To, CABINET_2);
    type(BOXES.Product, "p-cable");
    marks(MOVE, "after another product was chosen, which empties From", [
      ["From", null],
    ]);
    await press();
    refused(MOVE, "after a press with From emptied by the product", "From", [
      ["Product", null],
      ["Qty", null],
      ["From", PLACE],
      ["To", null],
    ]);
    expect(moved(move)).toEqual([]);

    // Adjust stock: the switch takes away the marks of the boxes that go, and no others.
    const ADJUST = "Adjust stock";
    const adjust = refusingApi();
    await openStock(adjust, ADJUST);
    await press();
    refused(ADJUST, "after a press with nothing filled in", "Product", [
      ["Product", PRODUCT],
      ["Qty", QTY_WHOLE],
      ["Take from", PLACE],
      ["Reason", REASON],
    ]);
    fireEvent.click(within(dialog()).getByLabelText(/^Add to stock/));
    marks(ADJUST, "after the switch to Add to stock", [
      ["Product", PRODUCT],
      ["Qty", QTY_WHOLE],
      ["Put in", null],
      ["Reason", REASON],
    ]);
    await press();
    refused(
      ADJUST,
      "after a press on Add to stock with nothing filled in",
      "Product",
      [
        ["Product", PRODUCT],
        ["Qty", QTY_WHOLE],
        ["Put in", PLACE],
        ["Reason", REASON],
      ],
    );
    fireEvent.click(within(dialog()).getByLabelText(/^Take out of stock/));
    marks(ADJUST, "after the switch back to Take out of stock", [
      ["Product", PRODUCT],
      ["Qty", QTY_WHOLE],
      ["Take from", null],
      ["Reason", REASON],
    ]);
    type(BOXES.Product, "p-fan");
    type(BOXES["Take from"], CABINET_1);
    type(BOXES.Qty, "3");
    await press();
    refused(
      ADJUST,
      "after a press with 3 from a place with 2 and no reason",
      "Qty",
      [
        ["Product", null],
        ["Qty", ONLY_2],
        ["Take from", null],
        ["Reason", REASON],
      ],
    );
    expect(moved(adjust)).toEqual([]);
  });
});
