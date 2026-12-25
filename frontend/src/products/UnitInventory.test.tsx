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
  type Product,
  ProductsError,
  type ProductsApi,
} from "./productsClient";
import { UnitInventoryCard } from "./UnitInventory";

afterEach(() => {
  cleanup();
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
    cost_usd_cents: 2500,
    mark_up_basis_points: 2000,
    min_mark_up_basis_points: 1500,
    max_mark_up_basis_points: null,
    price_usd_cents: 3000,
    real_mark_up_basis_points: 2000,
    reorder_level: null,
    reorder_quantity: null,
    discontinued: false,
    version: 1,
    stock: "3",
    low_stock: false,
    ...extra,
  };
}

const FAN = product({});
const BED = product({
  product_id: "p-bed",
  sku: "P0002",
  name_en: "Bed",
  name_kh: null,
  category_code: "FURNITURE",
  cost_usd_cents: 12000,
  stock: "1",
});
const SOAP = product({
  product_id: "p-soap",
  sku: "P0003",
  name_en: "Soap",
  name_kh: null,
  category_code: "SUPPLIES",
  stock: "9",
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
    { code: "APPLIANCES", name_en: "Appliances", name_kh: null, kind: "ITEM" },
    { code: "SUPPLIES", name_en: "Supplies", name_kh: null, kind: "ITEM" },
  ],
  products: [FAN, BED, SOAP],
};

const W01 = { unit_id: "unit-w01", item_id: "item-cabinet", number: 1 };
const BEDROOM = { unit_id: "unit-101", item_id: "item-bedroom", number: 1 };
const LIVING = { unit_id: "unit-101", item_id: "item-living", number: 1 };

function line(item: Product, quantity: string) {
  return {
    product_id: item.product_id,
    sku: item.sku,
    name_en: item.name_en,
    measure_unit: item.measure_unit,
    quantity,
  };
}

function locations(unitStock: ReturnType<typeof line>[] = []): Locations {
  return {
    places: [
      {
        ...W01,
        unit_number: "W01",
        for_rent: false,
        name_en: "Cabinet",
        name_kh: null,
        stock: [line(FAN, "2"), line(BED, "1"), line(SOAP, "9")],
      },
      {
        ...BEDROOM,
        unit_number: "U101",
        for_rent: true,
        name_en: "Bedroom",
        name_kh: null,
        stock: unitStock,
      },
      {
        ...LIVING,
        unit_number: "U101",
        for_rent: true,
        name_en: "Living room",
        name_kh: null,
        stock: [],
      },
      {
        unit_id: "unit-102",
        item_id: "item-bedroom",
        number: 1,
        unit_number: "U102",
        for_rent: true,
        name_en: "Bedroom",
        name_kh: null,
        stock: [line(FAN, "4")],
      },
    ],
    features: [],
  };
}

function apiOf(extra: Partial<ProductsApi> = {}) {
  return {
    catalogue: vi.fn(() => Promise.resolve(CATALOGUE)),
    addProduct: vi.fn(() =>
      Promise.resolve({
        ...CATALOGUE,
        products: [
          ...CATALOGUE.products,
          product({
            product_id: "p-chair",
            sku: "P0004",
            name_en: "Chair",
            name_kh: null,
            category_code: "FURNITURE",
            stock: "0",
          }),
        ],
      }),
    ),
    changeProduct: vi.fn(() => Promise.resolve(CATALOGUE)),
    setMarkUps: vi.fn(() => Promise.resolve(CATALOGUE)),
    setServiceCost: vi.fn(() => Promise.resolve(CATALOGUE)),
    prices: vi.fn(() => Promise.resolve([])),
    movements: vi.fn(() => Promise.resolve([])),
    recordMovement: vi.fn(() => Promise.resolve("SM260005")),
    recordMovements: vi.fn(() => Promise.resolve(["SM260003", "SM260004"])),
    locations: vi.fn(() => Promise.resolve(locations())),
    addPlace: vi.fn(() => Promise.resolve(2)),
    ...extra,
  };
}

const STAFF = new Set(["products.read", "stock.purchase", "stock.transfer"]);
const MANAGER = new Set([...STAFF, "products.manage", "stock.adjust"]);

function show(api: ProductsApi, capabilities: ReadonlySet<string>) {
  return render(
    <UnitInventoryCard
      api={api}
      capabilities={capabilities}
      language="en"
      propertyId="property-1"
      unitId="unit-101"
      unitNumber="U101"
    />,
  );
}

function pick(scope: HTMLElement, label: string | RegExp, value: string) {
  fireEvent.change(within(scope).getByLabelText(label), {
    target: { value },
  });
}

const W01_KEY = "unit-w01|item-cabinet|1";
const BEDROOM_KEY = "unit-101|item-bedroom|1";
const LIVING_KEY = "unit-101|item-living|1";

async function openForm() {
  fireEvent.click(
    await screen.findByRole("button", { name: "Unit inventory" }),
  );
  return screen.findByRole("dialog", { name: "Unit inventory: U101" });
}

describe("Unit page › Unit inventory (V1.1 part 5, DL-122)", () => {
  it("TEST-FE-1148 the Unit page counts what is in the Unit from the stock, starts empty, and is hidden without products.read", async () => {
    const empty = apiOf();
    show(empty, STAFF);
    expect(await screen.findByText("Nothing in this Unit yet.")).toBeTruthy();
    expect(empty.locations).toHaveBeenCalledWith("property-1");
    cleanup();

    const full = apiOf({
      locations: vi.fn(() =>
        Promise.resolve({
          ...locations([line(FAN, "2"), line(BED, "1")]),
          places: locations([line(FAN, "2"), line(BED, "1")]).places.map(
            (place) =>
              place.item_id === "item-living" && place.unit_id === "unit-101"
                ? { ...place, stock: [line(FAN, "4")] }
                : place,
          ),
        }),
      ),
    });
    show(full, STAFF);
    expect(await screen.findByText(/7 items in 2 places/)).toBeTruthy();
    cleanup();

    const hidden = apiOf();
    const { container } = show(hidden, new Set(["units.read"]));
    expect(container.textContent).toBe("");
    expect(hidden.locations).not.toHaveBeenCalled();
  });

  it("TEST-FE-1149 the form puts items in from storage row by row, lists only Furniture and Appliances in storage, refuses more than a storage place holds, and saves every row together as Transfers", async () => {
    const api = apiOf();
    show(api, STAFF);
    const form = await openForm();
    // Soap is in storage but is not Furniture or Appliances; U102's fan is not storage.
    const items = within(form).getByLabelText("Item 1");
    expect(items.textContent).toContain("Fan");
    expect(items.textContent).toContain("Bed");
    expect(items.textContent).not.toContain("Soap");
    expect(within(form).queryByLabelText("Item 2")).toBeNull();

    pick(form, "Location 1", BEDROOM_KEY);
    pick(form, "Item 1", "p-bed");
    expect(within(form).getByLabelText("Storage 1").textContent).toContain(
      "W01 · Cabinet 1 (1 here)",
    );
    pick(form, "Storage 1", W01_KEY);
    fireEvent.change(within(form).getByLabelText("Qty 1"), {
      target: { value: "1" },
    });
    // A new row appears when the last one is used.
    pick(form, "Location 2", LIVING_KEY);
    pick(form, "Item 2", "p-fan");
    pick(form, "Storage 2", W01_KEY);
    fireEvent.change(within(form).getByLabelText("Qty 2"), {
      target: { value: "3" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(within(form).getByRole("alert").textContent).toContain(
      "Row 2: only 2 in that storage place",
    );
    expect(api.recordMovements).not.toHaveBeenCalled();

    fireEvent.change(within(form).getByLabelText("Qty 2"), {
      target: { value: "2" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.recordMovements).toHaveBeenCalledTimes(1);
    });
    expect(api.recordMovements).toHaveBeenCalledWith("property-1", [
      expect.objectContaining({
        kind: "TRANSFER",
        product_id: "p-bed",
        quantity: "1",
        from: W01,
        to: BEDROOM,
      }),
      expect.objectContaining({
        kind: "TRANSFER",
        product_id: "p-fan",
        quantity: "2",
        from: W01,
        to: LIVING,
      }),
    ]);
    expect(await screen.findByText("Bed, Fan moved into U101.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("TEST-FE-1150 New purchase buys into a storage place (Reorder fills the last cost; New product only for a Manager) and goes back to the form with the item already in a row", async () => {
    const api = apiOf();
    show(api, MANAGER);
    let form = await openForm();
    fireEvent.click(within(form).getByRole("button", { name: "New purchase" }));
    let buy = await screen.findByRole("dialog", { name: "New purchase" });
    pick(buy, /^Product/, "p-fan");
    expect(within(buy).getByLabelText(/^Cost of one/)).toHaveProperty(
      "value",
      "25.00",
    );
    fireEvent.change(within(buy).getByLabelText(/^Qty/), {
      target: { value: "1" },
    });
    pick(buy, /^Put in/, W01_KEY);
    fireEvent.click(within(buy).getByRole("button", { name: "Save" }));
    form = await screen.findByRole("dialog", { name: "Unit inventory: U101" });
    expect(api.recordMovement).toHaveBeenCalledWith(
      "property-1",
      expect.objectContaining({
        kind: "PURCHASE",
        product_id: "p-fan",
        quantity: "1",
        to: W01,
        unit_cost_usd_cents: 2500,
      }),
    );
    expect(await screen.findByText("Fan bought.")).toBeTruthy();
    expect(within(form).getByLabelText("Item 1")).toHaveProperty(
      "value",
      "p-fan",
    );
    expect(within(form).getByLabelText("Storage 1")).toHaveProperty(
      "value",
      W01_KEY,
    );
    expect(within(form).getByLabelText("Qty 1")).toHaveProperty("value", "1");

    fireEvent.click(within(form).getByRole("button", { name: "New purchase" }));
    buy = await screen.findByRole("dialog", { name: "New purchase" });
    fireEvent.click(within(buy).getByLabelText("New product"));
    fireEvent.change(within(buy).getByLabelText(/^Name in English/), {
      target: { value: "Chair" },
    });
    pick(buy, "Category", "FURNITURE");
    fireEvent.change(within(buy).getByLabelText(/^Cost of one/), {
      target: { value: "15" },
    });
    pick(buy, /^Put in/, W01_KEY);
    fireEvent.click(within(buy).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.recordMovement).toHaveBeenCalledTimes(2);
    });
    expect(api.addProduct).toHaveBeenCalledWith(
      "property-1",
      expect.objectContaining({
        name_en: "Chair",
        category_code: "FURNITURE",
        measure_unit: "PIECE",
      }),
    );
    expect(api.recordMovement).toHaveBeenLastCalledWith(
      "property-1",
      expect.objectContaining({
        kind: "PURCHASE",
        product_id: "p-chair",
        unit_cost_usd_cents: 1500,
      }),
    );
    cleanup();

    show(apiOf(), STAFF);
    form = await openForm();
    fireEvent.click(within(form).getByRole("button", { name: "New purchase" }));
    buy = await screen.findByRole("dialog", { name: "New purchase" });
    expect(within(buy).queryByLabelText("New product")).toBeNull();
  });

  it("TEST-FE-1151 Take out sends an item back to storage or records it as Broken or lost (Manager only), always with a reason; a refusal stays in the form", async () => {
    const api = apiOf({
      locations: vi.fn(() => Promise.resolve(locations([line(FAN, "1")]))),
    });
    show(api, STAFF);
    let form = await openForm();
    const now = within(form).getByText("Now in this Unit");
    expect(now).toBeTruthy();
    fireEvent.click(
      within(form).getByRole("button", { name: "Take out: Fan, Bedroom 1" }),
    );
    let take = await screen.findByRole("dialog", { name: "Take out Fan" });
    expect(within(take).getByLabelText(/^Broken or lost/)).toHaveProperty(
      "disabled",
      true,
    );
    pick(take, /^Put in/, W01_KEY);
    fireEvent.click(within(take).getByRole("button", { name: "Save" }));
    const reason = within(take).getByLabelText(/^Reason/);
    expect
      .soft(
        reason.getAttribute("aria-invalid"),
        "Take out: the Reason box is not marked aria-invalid",
      )
      .toBe("true");
    const told = document.getElementById(
      reason.getAttribute("aria-describedby") ?? "",
    );
    const said =
      reason.closest(".ui-field")?.contains(told) === true
        ? (told?.textContent ?? "")
        : "";
    expect
      .soft(
        said,
        `Take out: the message that the Reason box points to in its own field is "${said}"`,
      )
      .toContain("Enter the reason.");
    fireEvent.change(within(take).getByLabelText(/^Reason/), {
      target: { value: "Tenant moved out" },
    });
    fireEvent.click(within(take).getByRole("button", { name: "Save" }));
    await screen.findByRole("dialog", { name: "Unit inventory: U101" });
    expect(api.recordMovement).toHaveBeenCalledWith(
      "property-1",
      expect.objectContaining({
        kind: "TRANSFER",
        product_id: "p-fan",
        from: BEDROOM,
        to: W01,
        reason: "Tenant moved out",
      }),
    );
    expect(await screen.findByText("Fan taken out.")).toBeTruthy();
    cleanup();

    const refused = apiOf({
      locations: vi.fn(() => Promise.resolve(locations([line(FAN, "1")]))),
      recordMovement: vi.fn(() =>
        Promise.reject(
          new ProductsError(409, "There is not enough stock at this place"),
        ),
      ),
    });
    show(refused, MANAGER);
    form = await openForm();
    fireEvent.click(
      within(form).getByRole("button", { name: "Take out: Fan, Bedroom 1" }),
    );
    take = await screen.findByRole("dialog", { name: "Take out Fan" });
    fireEvent.click(within(take).getByLabelText(/^Broken or lost/));
    expect(within(take).queryByLabelText(/^Put in/)).toBeNull();
    fireEvent.change(within(take).getByLabelText(/^Reason/), {
      target: { value: "Broken" },
    });
    fireEvent.click(within(take).getByRole("button", { name: "Save" }));
    expect((await within(take).findByRole("alert")).textContent).toContain(
      "There is not enough stock at this place",
    );
    expect(refused.recordMovement).toHaveBeenCalledWith(
      "property-1",
      expect.objectContaining({
        kind: "ADJUSTMENT_OUT",
        from: BEDROOM,
        to: null,
        reason: "Broken",
      }),
    );
  });
});

describe("The message about a wrong box is at its box (UX-46, T87)", () => {
  const MONEY = "Enter an amount above 0, like 12.50.";
  const QTY_WHOLE = "Enter a quantity above 0 (a whole number).";
  const NOT_SAVED = "Not saved: Made-up refusal";
  const NEW_PRODUCT = "New purchase, New product";

  const CABLE = product({
    product_id: "p-cable",
    sku: "P0005",
    name_en: "Cable",
    name_kh: null,
    measure_unit: "METRE",
    stock: "0",
  });

  /** A server that refuses every stock movement with the same words. 3 Fans are in the Unit. */
  function refusingApi(): ProductsApi {
    return apiOf({
      catalogue: vi.fn(() =>
        Promise.resolve({
          ...CATALOGUE,
          products: [...CATALOGUE.products, CABLE],
        }),
      ),
      locations: vi.fn(() => Promise.resolve(locations([line(FAN, "3")]))),
      recordMovement: vi.fn(() =>
        Promise.reject(new ProductsError(409, "Made-up refusal")),
      ),
    });
  }

  /** The card with the two rules that App draws once for every form. */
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
    pick(dialog(), label, value);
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

  /** The elements a box points to with aria-describedby, in their order. */
  const describedBy = (box: HTMLElement) =>
    (box.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .map((id) => document.getElementById(id))
      .filter((one) => one !== null);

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
    const said = describedBy(box)
      .filter(
        (one) =>
          one.classList.contains("ui-error") &&
          box.closest(".ui-field")?.contains(one) === true,
      )
      .map((one) => one.textContent)
      .join(" ");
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

  const openCard = (api: ProductsApi) => {
    cleanup();
    render(
      <AsInApp>
        <UnitInventoryCard
          api={api}
          capabilities={MANAGER}
          language="en"
          propertyId="property-1"
          unitId="unit-101"
          unitNumber="U101"
        />
      </AsInApp>,
    );
    return openForm();
  };
  const openTakeOut = async (api: ProductsApi) => {
    const form = await openCard(api);
    fireEvent.click(
      within(form).getByRole("button", { name: "Take out: Fan, Bedroom 1" }),
    );
    await screen.findByRole("dialog", { name: "Take out Fan" });
    type(/^Put in/, W01_KEY);
    type(/^Reason/, "Made-up reason");
  };
  const openBuy = async (api: ProductsApi) => {
    const form = await openCard(api);
    fireEvent.click(within(form).getByRole("button", { name: "New purchase" }));
    await screen.findByRole("dialog", { name: "New purchase" });
  };
  const openReorder = async (api: ProductsApi) => {
    await openBuy(api);
    type(/^Product/, "p-fan");
    type(/^Put in/, W01_KEY);
  };
  const openNew = async (api: ProductsApi) => {
    await openBuy(api);
    fireEvent.click(within(dialog()).getByLabelText("New product"));
    type(/^Name in English/, "Chair");
    type(/^Cost of one/, "15");
    type(/^Put in/, W01_KEY);
  };

  it("TEST-FE-2926 (UX-46) a wrong quantity or cost in Take out and New purchase of the Unit inventory is marked at its own box with its message under it and the cursor on the first wrong box, the mark goes as soon as the box is right, and an older message at the foot does not come back", async () => {
    interface WrongBox {
      form: string;
      name: string;
      label: string | RegExp;
      message: string;
      wrong: readonly [string, string];
      right: string;
      /** What the server gets for the right value. */
      value: unknown;
      /** Opens the form with every other box right. */
      open: (api: ProductsApi) => Promise<void>;
      /** The value of this box in every movement that was sent. */
      sent: (api: ProductsApi) => unknown[];
    }
    const moved = (api: ProductsApi) =>
      vi.mocked(api.recordMovement).mock.calls.map(([, body]) => body);
    const quantity = {
      name: "Qty",
      label: /^Qty/,
      message: QTY_WHOLE,
      wrong: ["1.5", "0"],
      right: "2",
      value: "2",
      sent: (api: ProductsApi) => moved(api).map((body) => body.quantity),
    } as const;
    const cost = {
      name: "Cost of one",
      label: /^Cost of one/,
      message: MONEY,
      wrong: ["12,5", "1.250"],
      right: "12,50",
      value: 1_250,
      sent: (api: ProductsApi) =>
        moved(api).map((body) => body.unit_cost_usd_cents),
    } as const;
    const boxes: readonly WrongBox[] = [
      { ...quantity, form: "Take out", open: openTakeOut },
      {
        ...quantity,
        form: "Take out",
        message: "There is only 3 at this place.",
        wrong: ["5", "4"],
        open: openTakeOut,
      },
      { ...quantity, form: "New purchase", open: openReorder },
      { ...cost, form: "New purchase", open: openReorder },
      { ...quantity, form: NEW_PRODUCT, open: openNew },
      { ...cost, form: NEW_PRODUCT, open: openNew },
    ];

    for (const one of boxes) {
      const { form, name, label, message, right, value, open, sent } = one;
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
      const texts = describedBy(box).map((element) => element.textContent);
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

    const atQty = (form: string, moment: string, message: string | null) => {
      look(form, "Qty", /^Qty/, moment, message);
    };
    const atCost = (form: string, moment: string, message: string | null) => {
      look(form, "Cost of one", /^Cost of one/, moment, message);
    };

    // Take out: the message always says what is wrong now.
    const take = refusingApi();
    await openTakeOut(take);
    type(/^Qty/, "1.5");
    await press();
    type(/^Qty/, "5");
    atQty(
      "Take out",
      'after "1.5" was changed to 5 from a place with 3',
      "There is only 3 at this place.",
    );
    expect(moved(take)).toEqual([]);

    // New purchase: both boxes are marked in one press that also has no place.
    const BUY = "New purchase";
    const buy = refusingApi();
    await openBuy(buy);
    type(/^Product/, "p-fan");
    type(/^Qty/, "1.5");
    type(/^Cost of one/, "12,5");
    await press();
    const both = 'after "1.5" and "12,5" in one press with no place';
    atQty(BUY, both, QTY_WHOLE);
    atCost(BUY, both, MONEY);
    footSays(BUY, both, "");
    cursorOn(BUY, "Qty", /^Qty/, both);
    type(/^Qty/, "2");
    atQty(BUY, "after only the Qty was put right", null);
    atCost(BUY, "after only the Qty was put right", MONEY);
    // Another product fills in its last cost.
    type(/^Product/, "p-bed");
    atCost(BUY, "after a product with a last cost was chosen", null);
    await press();
    const noPlace = "after a press with no place";
    atQty(BUY, noPlace, null);
    atCost(BUY, noPlace, null);
    look(BUY, "Put in", /^Put in/, noPlace, "Choose a place.");
    footSays(BUY, noPlace, "");
    cursorOn(BUY, "Put in", /^Put in/, noPlace);
    // Qty is judged by the unit of the chosen product.
    type(/^Qty/, "1.5");
    await press();
    const pieces = 'after "1.5" pieces, with the place still missing';
    atQty(BUY, pieces, QTY_WHOLE);
    footSays(BUY, pieces, "");
    type(/^Product/, "p-cable");
    atQty(BUY, "after a product in metres was chosen", null);
    type(/^Product/, "p-bed");
    atQty(
      BUY,
      "after a product in pieces was chosen again, before a press",
      null,
    );
    await press();
    type(/^Product/, "");
    atQty(BUY, "after the product was set back to Choose", null);
    await press();
    const noProduct = "after a press with no product";
    atQty(BUY, noProduct, null);
    look(BUY, "Product", /^Product/, noProduct, "Choose a product.");
    footSays(BUY, noProduct, "");
    expect(moved(buy)).toEqual([]);

    // New product is a long form: the summary at its top has a line for each wrong box.
    const fresh = refusingApi();
    await openNew(fresh);
    type(/^Qty/, "1.5");
    type(/^Cost of one/, "12,5");
    await press();
    const summary = () =>
      Array.from(dialog().querySelectorAll(".ui-errsum li")).map(
        (item) => item.textContent,
      );
    const lines = summary();
    expect
      .soft(
        lines,
        `${NEW_PRODUCT}: the summary at the top has the lines "${lines.join('", "')}" after "1.5" and "12,5" in one press`,
      )
      .toEqual([`Qty: ${QTY_WHOLE}`, `Cost of one: ${MONEY}`]);
    cursorOn(NEW_PRODUCT, "Qty", /^Qty/, 'after "1.5" and "12,5" in one press');
    type(/^Qty/, "2");
    // The line of Qty goes with its mark, without a new press (T89).
    await tick();
    const costLeft = summary();
    expect
      .soft(
        costLeft,
        `${NEW_PRODUCT}: the summary has the lines "${costLeft.join('", "')}" after only the Qty was put right`,
      )
      .toEqual([`Cost of one: ${MONEY}`]);
    type(/^Cost of one/, "12,50");
    await tick();
    const left = summary();
    expect
      .soft(
        left,
        `${NEW_PRODUCT}: the summary still has the lines "${left.join('", "')}" after both boxes were put right`,
      )
      .toEqual([]);
    expect(moved(fresh)).toEqual([]);
    expect(fresh.addProduct).not.toHaveBeenCalled();
  });

  it("TEST-FE-2932 (UX-46) a missing name, product, place or reason in Take out and New purchase of the Unit inventory is marked at its own box with its message under it and the cursor on the first wrong box, in the same press as a wrong number, New product lists every wrong box in the summary at its top, and the switch between the two kinds takes all marks away", async () => {
    const NAME = "Enter a name of 1 to 120 letters.";
    const PRODUCT = "Choose a product.";
    const PLACE = "Choose a place.";
    const REASON = "Enter the reason.";
    const ONLY_3 = "There is only 3 at this place.";
    const PUT_IN_HELP =
      "The item goes into a storage place first, then into a row of the Unit inventory.";
    const TAKE = "Take out";
    const REORDER = "New purchase, Reorder purchase";
    const BOXES = {
      "Name in English": /^Name in English/,
      Product: /^Product/,
      Qty: /^Qty/,
      "Cost of one": /^Cost of one/,
      "Put in": /^Put in/,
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
      /** The help text under the box, which stays described after the message. */
      help?: string;
      right: string;
      /** What the server gets for the right value. */
      value: unknown;
      /** Opens the form with every box right. */
      open: (api: ProductsApi) => Promise<void>;
      /** The value of this box in every request that was sent. */
      sent: (api: ProductsApi) => unknown[];
    }
    const moved = (api: ProductsApi) =>
      vi.mocked(api.recordMovement).mock.calls.map(([, body]) => body);
    const added = (api: ProductsApi) =>
      vi.mocked(api.addProduct).mock.calls.map(([, body]) => body);

    const placeBox = {
      name: "Put in",
      wrong: [{ value: "", words: "no place", message: PLACE }],
      right: W01_KEY,
      value: W01,
      sent: (api: ProductsApi) => moved(api).map((body) => body.to),
    } as const;
    const boxes: readonly RequiredBox[] = [
      { ...placeBox, form: TAKE, open: openTakeOut },
      {
        form: TAKE,
        name: "Reason",
        wrong: [
          { value: "", words: "no reason", message: REASON },
          { value: "   ", words: "a reason of only spaces", message: REASON },
        ],
        right: "Made-up reason",
        value: "Made-up reason",
        open: openTakeOut,
        sent: (api) => moved(api).map((body) => body.reason),
      },
      {
        form: REORDER,
        name: "Product",
        wrong: [{ value: "", words: "no product", message: PRODUCT }],
        right: "p-fan",
        value: "p-fan",
        open: openReorder,
        sent: (api) => moved(api).map((body) => body.product_id),
      },
      { ...placeBox, form: REORDER, help: PUT_IN_HELP, open: openReorder },
      {
        form: NEW_PRODUCT,
        name: "Name in English",
        wrong: [
          { value: "", words: "no name", message: NAME },
          {
            value: "a".repeat(121),
            words: "a name of 121 letters",
            message: NAME,
          },
        ],
        right: "Chair",
        value: "Chair",
        open: openNew,
        sent: (api) => added(api).map((body) => body.name_en),
      },
      { ...placeBox, form: NEW_PRODUCT, help: PUT_IN_HELP, open: openNew },
    ];

    for (const one of boxes) {
      const { form, name, wrong, help, right, value, open, sent } = one;
      const label = BOXES[name];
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
        const texts = describedBy(box).map((element) => element.textContent);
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
          .soft(sent(api), `${form}: a form with ${words} was sent`)
          .toEqual([]);
        type(label, right);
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
      type(label, right);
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
      type(label, right);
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
    /** What one refused press shows: the marks, the foot and the cursor on the first one. */
    const refused = (
      form: string,
      moment: string,
      first: Box,
      expected: readonly (readonly [Box, string | null])[],
      atFoot = "",
    ) => {
      marks(form, moment, expected);
      footSays(form, moment, atFoot);
      cursorOn(form, first, BOXES[first], moment);
    };
    const summarySays = (
      form: string,
      moment: string,
      expected: readonly string[],
    ) => {
      const lines = Array.from(
        dialog().querySelectorAll(".ui-errsum li"),
        (item) => item.textContent,
      );
      expect
        .soft(
          lines,
          `${form}: the summary at the top has the lines "${lines.join('", "')}" ${moment}`,
        )
        .toEqual(expected);
    };
    const choose = (kind: string | RegExp) => {
      fireEvent.click(within(dialog()).getByLabelText(kind));
    };

    // Take out: every wrong box is marked in one press.
    const take = refusingApi();
    await openTakeOut(take);
    type(BOXES.Qty, "5");
    type(BOXES["Put in"], "");
    type(BOXES.Reason, "");
    await press();
    refused(
      TAKE,
      "after a press with 5 from a place with 3, no place and no reason",
      "Qty",
      [
        ["Qty", ONLY_3],
        ["Put in", PLACE],
        ["Reason", REASON],
      ],
    );
    // Broken or lost has no Put in. Back again the box is new, and only a press sets a mark.
    choose(/^Broken or lost/);
    marks(TAKE, "after the switch to Broken or lost", [
      ["Qty", ONLY_3],
      ["Reason", REASON],
    ]);
    choose(/^Back to storage/);
    marks(TAKE, "after the switch back to Back to storage", [
      ["Qty", ONLY_3],
      ["Put in", null],
      ["Reason", REASON],
    ]);
    expect(moved(take)).toEqual([]);

    // Reorder purchase: every wrong box is marked in one press, also Qty with no product.
    const buy = refusingApi();
    await openBuy(buy);
    for (const typed of ["", "0", "abc"]) {
      type(BOXES.Qty, typed);
      await press();
      refused(
        REORDER,
        `after a press with "${typed}" in Qty and nothing else filled in`,
        "Product",
        [
          ["Product", PRODUCT],
          ["Qty", QTY_WHOLE],
          ["Cost of one", MONEY],
          ["Put in", PLACE],
        ],
      );
    }
    // The product fills in its last cost.
    type(BOXES.Product, "p-fan");
    marks(REORDER, "after a product with a last cost was chosen", [
      ["Product", null],
      ["Qty", QTY_WHOLE],
      ["Cost of one", null],
      ["Put in", PLACE],
    ]);
    // "1.5" is right for some units, so it is judged only when the product is known.
    type(BOXES.Product, "");
    type(BOXES.Qty, "1.5");
    await press();
    refused(REORDER, 'after a press with "1.5" and no product', "Product", [
      ["Product", PRODUCT],
      ["Qty", null],
    ]);
    type(BOXES.Product, "p-fan");
    marks(REORDER, 'after "1.5" and then a product in pieces, before a press', [
      ["Product", null],
      ["Qty", null],
    ]);
    await press();
    refused(REORDER, 'after a press with "1.5" pieces and no place', "Qty", [
      ["Product", null],
      ["Qty", QTY_WHOLE],
      ["Put in", PLACE],
    ]);
    expect(moved(buy)).toEqual([]);

    // New product is a long form: its summary has a line for each wrong box.
    const fresh = refusingApi();
    await openBuy(fresh);
    choose("New product");
    await press();
    const nothing = "after a press with no name, no cost and no place";
    refused(NEW_PRODUCT, nothing, "Name in English", [
      ["Name in English", NAME],
      ["Qty", null],
      ["Cost of one", MONEY],
      ["Put in", PLACE],
    ]);
    summarySays(NEW_PRODUCT, nothing, [
      `Name in English: ${NAME}`,
      `Cost of one: ${MONEY}`,
      `Put in: ${PLACE}`,
    ]);
    type(BOXES["Name in English"], "Chair");
    type(BOXES["Cost of one"], "15");
    type(BOXES["Put in"], W01_KEY);
    await tick();
    const allRight = "after every box was put right";
    marks(NEW_PRODUCT, allRight, [
      ["Name in English", null],
      ["Cost of one", null],
      ["Put in", null],
    ]);
    summarySays(NEW_PRODUCT, allRight, []);

    // The switch between the two kinds takes all marks away, and the summary with them.
    type(BOXES["Name in English"], "");
    type(BOXES.Qty, "0");
    type(BOXES["Cost of one"], "12,5");
    type(BOXES["Put in"], "");
    await press();
    refused(
      NEW_PRODUCT,
      'after a press with "0", "12,5", no name and no place',
      "Name in English",
      [
        ["Name in English", NAME],
        ["Qty", QTY_WHOLE],
        ["Cost of one", MONEY],
        ["Put in", PLACE],
      ],
    );
    choose("Reorder purchase");
    await tick();
    const toReorder = "after the switch from New product to Reorder purchase";
    const noMarks = [
      ["Qty", null],
      ["Cost of one", null],
      ["Put in", null],
    ] as const;
    marks(REORDER, toReorder, [["Product", null], ...noMarks]);
    summarySays(REORDER, toReorder, []);
    choose("New product");
    type(BOXES["Name in English"], "Chair");
    await press();
    marks(NEW_PRODUCT, 'after a press with "0", "12,5" and no place', [
      ["Name in English", null],
      ["Qty", QTY_WHOLE],
      ["Cost of one", MONEY],
      ["Put in", PLACE],
    ]);
    choose("Reorder purchase");
    await tick();
    const again = `${toReorder} with a right name`;
    marks(REORDER, again, [["Product", null], ...noMarks]);
    summarySays(REORDER, again, []);
    await press();
    refused(REORDER, "after a press on the other kind", "Product", [
      ["Product", PRODUCT],
      ["Qty", QTY_WHOLE],
      ["Cost of one", MONEY],
      ["Put in", PLACE],
    ]);
    choose("New product");
    marks(
      NEW_PRODUCT,
      "after the switch from Reorder purchase to New product",
      [["Name in English", null], ...noMarks],
    );
    expect(moved(fresh)).toEqual([]);
    expect(added(fresh)).toEqual([]);

    // With no storage place there is no list to mark, so its message is at the foot.
    const bare = refusingApi();
    vi.mocked(bare.locations).mockImplementation(() => {
      const all = locations([line(FAN, "3")]);
      return Promise.resolve({
        ...all,
        places: all.places.filter((place) => place.for_rent),
      });
    });
    await openBuy(bare);
    choose("New product");
    expect(within(dialog()).queryByLabelText(BOXES["Put in"])).toBeNull();
    await press();
    refused(
      NEW_PRODUCT,
      "after a press with no name and no cost when there is no storage place",
      "Name in English",
      [
        ["Name in English", NAME],
        ["Qty", null],
        ["Cost of one", MONEY],
      ],
      PLACE,
    );
    type(BOXES["Name in English"], "Chair");
    type(BOXES["Cost of one"], "15");
    footSays(
      NEW_PRODUCT,
      "after the name and the cost were put right and there is still no storage place",
      PLACE,
    );
    choose("Reorder purchase");
    footSays(
      REORDER,
      "after the switch from New product when there is no storage place",
      "",
    );
    await press();
    refused(
      REORDER,
      "after a press with no product when there is no storage place",
      "Product",
      [["Product", PRODUCT]],
      PLACE,
    );
    expect(moved(bare)).toEqual([]);
    expect(added(bare)).toEqual([]);
  });
});

describe("New purchase uses nothing of a product chosen before (T93)", () => {
  const CABLE = product({
    product_id: "p-cable",
    sku: "P0005",
    name_en: "Cable",
    name_kh: null,
    measure_unit: "METRE",
    stock: "0",
  });
  /** A product that was never bought: it has no last cost. */
  const SHELF = product({
    product_id: "p-shelf",
    sku: "P0006",
    name_en: "Shelf",
    name_kh: null,
    category_code: "FURNITURE",
    cost_usd_cents: null,
    price_usd_cents: null,
    real_mark_up_basis_points: null,
    stock: "0",
  });

  const BOXES = {
    Product: /^Product/,
    "Name in English": /^Name in English/,
    Qty: /^Qty/,
    "Cost of one": /^Cost of one/,
    Supplier: /^Supplier/,
    "Receipt number": /^Receipt number/,
    "Put in": /^Put in/,
  } as const;
  type Box = keyof typeof BOXES;

  const dialog = () => screen.getByRole("dialog", { name: "New purchase" });

  const boxOf = (box: Box) =>
    within(dialog()).getByLabelText<HTMLInputElement | HTMLSelectElement>(
      BOXES[box],
    );

  const type = (box: Box, value: string) => {
    pick(dialog(), BOXES[box], value);
  };

  const choose = (kind: "New product" | "Reorder purchase") => {
    fireEvent.click(within(dialog()).getByLabelText(kind));
  };

  const press = async () => {
    fireEvent.click(within(dialog()).getByRole("button", { name: "Save" }));
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  };

  /** Opens New purchase again, from a new card. */
  const openBuy = async (extra: Partial<ProductsApi> = {}) => {
    cleanup();
    const api = apiOf({
      catalogue: vi.fn(() =>
        Promise.resolve({
          ...CATALOGUE,
          products: [...CATALOGUE.products, CABLE, SHELF],
        }),
      ),
      ...extra,
    });
    show(api, MANAGER);
    const form = await openForm();
    fireEvent.click(within(form).getByRole("button", { name: "New purchase" }));
    await screen.findByRole("dialog", { name: "New purchase" });
    return api;
  };

  /** The form stays open after a send, so that its boxes can be read. */
  const refusing = (): Partial<ProductsApi> => ({
    recordMovement: vi.fn(() =>
      Promise.reject(new ProductsError(409, "Made-up refusal")),
    ),
  });

  const sent = (api: ProductsApi) =>
    vi.mocked(api.recordMovement).mock.calls.map(([, body]) => body);

  const holds = (when: string, box: Box, value: string) => {
    const found = boxOf(box).value;
    expect
      .soft(
        found,
        `${when}: the ${box} box shows "${found}" and should ${value === "" ? "be empty" : `show "${value}"`}`,
      )
      .toBe(value);
  };

  const marked = (when: string, box: Box) => {
    expect
      .soft(
        boxOf(box).getAttribute("aria-invalid"),
        `${when}: the ${box} box with "${boxOf(box).value}" is not marked`,
      )
      .toBe("true");
  };

  /** The line under Cost about the price of the chosen product; "" when there is none. */
  const priceLine = () =>
    within(dialog()).queryByText(/^The price is now/)?.textContent ?? "";

  const noPriceLine = (when: string) => {
    const line = priceLine();
    expect
      .soft(line, `${when}: the line under the Cost of one box says "${line}"`)
      .toBe("");
  };

  it("TEST-FE-2928 New product in New purchase of the Unit inventory uses nothing of the product chosen before: its quantity is whole pieces, the old last cost and price line are gone and the saved message names the new product; what the person typed stays, and a product with no last cost does not keep the cost of another product", async () => {
    const cases: readonly (() => Promise<void>)[] = [
      // The unit: a new product is always counted in pieces.
      async () => {
        const when = "New product after a product in metres";
        const api = await openBuy(refusing());
        type("Product", "p-cable");
        type("Qty", "1.5");
        choose("New product");
        type("Name in English", "Chair");
        type("Cost of one", "15");
        type("Put in", W01_KEY);
        await press();
        const pieces = sent(api).map((body) => body.quantity);
        expect
          .soft(
            pieces,
            `${when}: a purchase of "${pieces.join('", "')}" pieces was sent from the Qty box`,
          )
          .toEqual([]);
        expect
          .soft(
            vi.mocked(api.addProduct).mock.calls.length,
            `${when}: the new product was added with "1.5" in the Qty box`,
          )
          .toBe(0);
        marked(when, "Qty");
      },
      // The cost that the form filled in, and the line about the price.
      async () => {
        const when = "New product after Fan, no cost typed";
        const api = await openBuy(refusing());
        type("Product", "p-fan");
        choose("New product");
        holds(when, "Cost of one", "");
        noPriceLine(when);
        type("Name in English", "Chair");
        type("Put in", W01_KEY);
        await press();
        const costs = sent(api).map((body) => body.unit_cost_usd_cents);
        expect
          .soft(
            costs,
            `${when}: a cost of ${costs.join(", ")} cents was sent for the new product, and nobody typed it in the Cost of one box`,
          )
          .toEqual([]);
      },
      // The saved message, and what is sent.
      async () => {
        const when = "New product after Fan, with a typed cost";
        const api = await openBuy();
        type("Product", "p-fan");
        choose("New product");
        type("Name in English", "Chair");
        type("Cost of one", "15");
        type("Put in", W01_KEY);
        noPriceLine(when);
        await press();
        const notice = await screen.findByText(/ bought\.$/);
        const said = notice.textContent.trim();
        expect
          .soft(said, `${when}: the saved message is "${said}"`)
          .toBe("Chair bought.");
        expect
          .soft(
            sent(api).map((body) => [
              body.product_id,
              body.quantity,
              body.unit_cost_usd_cents,
            ]),
            `${when}: the product, the quantity and the cost that were sent`,
          )
          .toEqual([["p-chair", "1", 1_500]]);
      },
      // What the person typed stays, in both directions.
      async () => {
        const typed = [
          ["Qty", "3"],
          ["Cost of one", "12.50"],
          ["Supplier", "Made-up shop"],
          ["Receipt number", "R-1"],
          ["Put in", W01_KEY],
        ] as const;
        await openBuy();
        type("Product", "p-fan");
        for (const [box, value] of typed) type(box, value);
        choose("New product");
        for (const [box, value] of typed)
          holds("New product after Fan, every box typed", box, value);
        choose("Reorder purchase");
        for (const [box, value] of typed)
          holds("Back to Reorder purchase, every box typed", box, value);
      },
      // Back again: the product, its last cost and its unit are there.
      async () => {
        const when = "Back to Reorder purchase of a product in metres";
        const api = await openBuy(refusing());
        type("Product", "p-cable");
        type("Qty", "1.5");
        type("Put in", W01_KEY);
        choose("New product");
        choose("Reorder purchase");
        holds(when, "Product", "p-cable");
        holds(when, "Cost of one", "25.00");
        expect
          .soft(
            priceLine(),
            `${when}: the line about the price under the Cost of one box`,
          )
          .toContain("The price is now $30.00.");
        await press();
        expect
          .soft(
            sent(api).map((body) => [
              body.product_id,
              body.quantity,
              body.unit_cost_usd_cents,
            ]),
            `${when}: the product, the quantity and the cost that were sent`,
          )
          .toEqual([["p-cable", "1.5", 2_500]]);
      },
      // Inside Reorder purchase: a product with no last cost.
      async () => {
        await openBuy();
        type("Product", "p-fan");
        type("Product", "p-shelf");
        holds(
          "Reorder purchase of Shelf (no last cost) after Fan",
          "Cost of one",
          "",
        );
      },
      async () => {
        await openBuy();
        type("Product", "p-fan");
        type("Cost of one", "12.50");
        type("Product", "p-shelf");
        holds(
          "Reorder purchase of Shelf (no last cost) after Fan with a typed cost",
          "Cost of one",
          "12.50",
        );
      },
    ];
    for (const one of cases) await one();
  });
});
