// DL-253 (parking step 2): the Parking page. TEST-FE-2331 to TEST-FE-2334.
// DL-254 (parking step 4b): New Parking agreement from a space. TEST-FE-2348.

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

import type { Building, BuildingApi } from "../buildingClient";
import {
  type ParkingApi,
  ParkingError,
  type ParkingSpace,
  type ParkingSpaceCreate,
  type ParkingSpaceSource,
} from "../parkingClient";
import {
  BUILDING_KEY,
  BuildingChoiceProvider,
  BuildingSwitch,
} from "../shell/buildingChoice";
import type { UnitSetupItem, UnitSetupLists } from "../unitClient";
import { ParkingPage } from "./ParkingPage";

afterEach(() => {
  cleanup();
});

function type(
  code: string,
  name: string,
  cents: number | null,
  extra: Partial<UnitSetupItem> = {},
): UnitSetupItem {
  return {
    item_id: `PARKING_TYPE-${code}`,
    list_kind: "PARKING_TYPE",
    code,
    name_en: name,
    name_km: null,
    sort_order: 0,
    removed: false,
    in_use: false,
    version: 1,
    feature_type_item_id: null,
    default_monthly_rent_usd_cents: cents,
    ...extra,
  };
}

const TYPES = [
  type("COVERED", "Covered car", 3500),
  type("MOTORBIKE", "Motorbike area", null),
];

function lists(): UnitSetupLists {
  return {
    lists: {
      FLOOR: [],
      UNIT_TYPE: [],
      VIEW: [],
      KITCHEN: [],
      ROOM_FEATURE: [],
      FEATURE_TYPE: [],
      UNIT_FEATURE: [],
      ITEM_TYPE: [],
      PARKING_TYPE: TYPES,
    },
    can_manage: true,
  };
}

function space(
  number: string,
  extra: Partial<ParkingSpace> = {},
): ParkingSpace {
  return {
    unit_id: `space-${number}`,
    unit_number: number,
    building_id: null,
    parking_type: "COVERED",
    area: "Ground floor",
    parking_capacity: 1,
    kept_for_short_stay_guests: false,
    default_monthly_rent_usd_cents: 3500,
    rent_from_type: true,
    version: 1,
    holds: [],
    ...extra,
  };
}

const HELD = space("P02", {
  holds: [
    {
      hold_id: "hold-1",
      hold_kind: "ROOM_LEASE",
      lease_id: "lease-1",
      lease_number: "U101L0026",
      customer_name: "Sok Dara",
      room_unit_number: "U101",
      plate_text: "2A-1234",
      vehicle_type: "COVERED",
      held_from: "2026-11-01",
      held_until: null,
    },
  ],
});

const SPACES = [
  space("P01"),
  HELD,
  space("P03", { kept_for_short_stay_guests: true }),
  space("MOTO", {
    parking_type: "MOTORBIKE",
    area: "Back yard",
    parking_capacity: 20,
    default_monthly_rent_usd_cents: 500,
    rent_from_type: false,
  }),
];

function apiOf(
  overrides: Partial<ParkingApi> = {},
  canManage = true,
): ParkingApi & Record<keyof ParkingApi, ReturnType<typeof vi.fn>> {
  return {
    list: vi.fn(() =>
      Promise.resolve({ items: SPACES, can_manage: canManage }),
    ),
    create: vi.fn((_property: string, source: ParkingSpaceCreate) =>
      Promise.resolve(
        space(source.unit_number, {
          ...source,
          default_monthly_rent_usd_cents: source.price_usd_cents ?? 3500,
          rent_from_type: source.price_usd_cents === null,
        }),
      ),
    ),
    update: vi.fn((current: ParkingSpace, source: ParkingSpaceSource) =>
      Promise.resolve({ ...current, ...source, version: current.version + 1 }),
    ),
    setTypePrice: vi.fn(),
    ...overrides,
  } as ParkingApi & Record<keyof ParkingApi, ReturnType<typeof vi.fn>>;
}

function show(
  api = apiOf(),
  setupLists = vi.fn(() => Promise.resolve(lists())),
) {
  render(
    <ParkingPage
      active
      api={api}
      language="en"
      propertyId="property-1"
      unitApi={{ setupLists }}
    />,
  );
  return api;
}

function rows(): HTMLTableRowElement[] {
  return within(screen.getByTestId("parking-list"))
    .getAllByRole<HTMLTableRowElement>("row")
    .slice(1);
}

describe("Parking page (DL-253)", () => {
  it("TEST-FE-2331 lists each space with its Parking Type, places used, price and who holds it; the count cards and the type filter narrow the table", async () => {
    const api = show();
    expect(await screen.findByText("4 parking spaces")).toBeInTheDocument();
    expect(api.list).toHaveBeenCalledWith("property-1");
    const table = rows();
    expect(table).toHaveLength(4);
    expect(table[0]).toHaveTextContent("P01");
    expect(table[0]).toHaveTextContent("Covered car");
    expect(table[0]).toHaveTextContent("0 of 1");
    expect(table[0]).toHaveTextContent("$35.00 (type price)");
    expect(table[1]).toHaveTextContent("1 of 1");
    expect(table[1]).toHaveTextContent("Sok Dara, room U101 · 2A-1234");
    expect(table[2]).toHaveTextContent("Short-stay guests");
    expect(table[3]).toHaveTextContent("Motorbike area");
    expect(table[3]).toHaveTextContent("0 of 20");
    expect(table[3]?.cells[4]).toHaveTextContent(/^\$5\.00$/);

    fireEvent.click(screen.getByRole("button", { name: /^Free/ }));
    expect(rows().map((row) => row.cells[0]?.textContent)).toEqual([
      "P01",
      "MOTO",
    ]);
    fireEvent.click(screen.getByRole("button", { name: /^In use/ }));
    expect(rows().map((row) => row.cells[0]?.textContent)).toEqual(["P02"]);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    fireEvent.change(screen.getByLabelText("Parking Type"), {
      target: { value: "MOTORBIKE" },
    });
    expect(rows().map((row) => row.cells[0]?.textContent)).toEqual(["MOTO"]);
  });

  it("TEST-FE-2332 New space checks its boxes, then saves with the Parking Type price or its own price; a person who may only read sees no New space or Edit", async () => {
    const api = show();
    fireEvent.click(await screen.findByRole("button", { name: "New space" }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Number of places/), {
      target: { value: "0" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("Enter the space number."),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("Enter where the space is."),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("Enter a whole number from 1 to 500."),
    ).toBeInTheDocument();
    expect(api.create).not.toHaveBeenCalled();
    // The type price shows while the space uses it.
    expect(within(dialog).getByTestId("parking-type-price")).toHaveTextContent(
      "Parking Type price: $35.00 a month",
    );
    fireEvent.change(within(dialog).getByLabelText(/^Space number/), {
      target: { value: " P05 " },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Area/), {
      target: { value: "Ground floor" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Number of places/), {
      target: { value: "1" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.create).toHaveBeenCalledWith("property-1", {
        unit_number: "P05",
        building_id: null,
        parking_type: "COVERED",
        area: "Ground floor",
        parking_capacity: 1,
        kept_for_short_stay_guests: false,
        price_usd_cents: null,
      });
    });
    expect(await screen.findByText("Space P05 was added.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "New space" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Space number/), {
      target: { value: "MOTO2" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Parking Type/), {
      target: { value: "MOTORBIKE" },
    });
    expect(within(dialog).getByTestId("parking-type-price")).toHaveTextContent(
      "This Parking Type has no price yet.",
    );
    fireEvent.change(within(dialog).getByLabelText(/^Area/), {
      target: { value: "Back yard" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Number of places/), {
      target: { value: "25" },
    });
    fireEvent.click(
      within(dialog).getByLabelText("Use the Parking Type price"),
    );
    fireEvent.change(within(dialog).getByLabelText("Price a month (USD)"), {
      target: { value: "5x" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("Enter an amount, such as 35.00."),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Price a month (USD)"), {
      target: { value: "5" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.create).toHaveBeenLastCalledWith(
        "property-1",
        expect.objectContaining({
          unit_number: "MOTO2",
          parking_type: "MOTORBIKE",
          parking_capacity: 25,
          price_usd_cents: 500,
        }),
      );
    });
    cleanup();

    show(apiOf({}, false));
    expect(await screen.findByText("4 parking spaces")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New space" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit space/ })).toBeNull();
  });

  it("TEST-FE-2333 a refused New space says why and keeps the form open; Edit space saves the whole space with the type price", async () => {
    const api = show(
      apiOf({
        create: vi.fn(() =>
          Promise.reject(new ParkingError("TYPE_HAS_NO_PRICE")),
        ),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "New space" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Space number/), {
      target: { value: "P09" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Area/), {
      target: { value: "Ground floor" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This Parking Type has no price yet. Set it in Settings › Unit setup › Parking Types, or type a price for this space.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    fireEvent.click(
      await screen.findByRole("button", { name: "Edit space: MOTO" }),
    );
    const edit = await screen.findByRole("dialog");
    expect(within(edit).queryByLabelText(/^Space number/)).toBeNull();
    expect(within(edit).getByLabelText("Price a month (USD)")).toHaveValue(
      "5.00",
    );
    fireEvent.change(within(edit).getByLabelText(/^Number of places/), {
      target: { value: "30" },
    });
    fireEvent.click(within(edit).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(api.update).toHaveBeenCalledWith(SPACES[3], {
        parking_type: "MOTORBIKE",
        area: "Back yard",
        parking_capacity: 30,
        kept_for_short_stay_guests: false,
        price_usd_cents: 500,
      });
    });
    expect(
      await screen.findByText("Space MOTO was saved."),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2334 an Edit refused because the space changed closes and reads the list again; a held space refused for fewer places says so; a failed read offers Retry", async () => {
    const update = vi
      .fn()
      .mockRejectedValueOnce(new ParkingError("PARKING_CAPACITY"))
      .mockRejectedValueOnce(new ParkingError("CHANGED"));
    const api = show(apiOf({ update }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit space: P02" }),
    );
    const edit = await screen.findByRole("dialog");
    fireEvent.click(within(edit).getByRole("button", { name: "Save" }));
    expect(await within(edit).findByRole("alert")).toHaveTextContent(
      "More vehicles hold this space than the new number of places.",
    );
    expect(api.list).toHaveBeenCalledTimes(1);
    fireEvent.click(within(edit).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await waitFor(() => {
      expect(api.list).toHaveBeenCalledTimes(2);
    });
    cleanup();

    const list = vi
      .fn()
      .mockRejectedValueOnce(new ParkingError("FAILED"))
      .mockResolvedValue({ items: SPACES, can_manage: true });
    show(apiOf({ list }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText("4 parking spaces")).toBeInTheDocument();
  });

  it("TEST-FE-2348 a person who may draft Leases gets New Parking agreement on each space not kept for guests; it opens the form for that space (DL-254)", async () => {
    render(
      <ParkingPage
        active
        api={apiOf({}, false)}
        canDraftLeases
        language="en"
        propertyId="property-1"
        unitApi={{ setupLists: vi.fn(() => Promise.resolve(lists())) }}
      />,
    );
    expect(await screen.findByText("4 parking spaces")).toBeInTheDocument();
    const links = screen.getAllByRole("link", {
      name: /^New Parking agreement: /,
    });
    expect(links.map((link) => link.getAttribute("aria-label"))).toEqual([
      "New Parking agreement: P01",
      "New Parking agreement: P02",
      "New Parking agreement: MOTO",
    ]);
    expect(links[0]).toHaveAttribute("href", "#/leases/space%3Aspace-P01");
    expect(screen.queryByRole("button", { name: /^Edit space/ })).toBeNull();
  });
});

describe("One building chosen in the side menu (DL-250)", () => {
  beforeEach(() => {
    // A device of its own: Node on some computers has no storage that works in a test.
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      clear: () => {
        values.clear();
      },
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => {
        values.delete(key);
      },
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const building = (id: string, name: string, order: number): Building => ({
    building_id: id,
    property_id: "property-1",
    name_en: name,
    name_km: null,
    address_text: null,
    description: null,
    takes_short_stays: false,
    sort_order: order,
    removed: false,
    unit_count: 1,
    version: 1,
  });
  const ONE = building("building-1", "Building One", 0);
  const TWO = building("building-2", "Building Two", 1);
  const good: BuildingApi["list"] = () =>
    Promise.resolve({ items: [ONE, TWO], can_manage: false });
  const broken: BuildingApi["list"] = () =>
    Promise.reject(new Error("offline"));

  const settled = () =>
    act(async () => {
      await new Promise((done) => {
        setTimeout(done, 0);
      });
    });

  /** Opens Parking as the app does: another page of the app reads the buildings again. */
  const open = (list: BuildingApi["list"]) => {
    const create = vi.fn<ParkingApi["create"]>((_property, source) =>
      Promise.resolve(
        space(source.unit_number, { building_id: source.building_id }),
      ),
    );
    const api = apiOf({
      create,
      list: vi.fn(() =>
        Promise.resolve({
          items: [
            space("P01", { building_id: "building-1" }),
            space("P02", { building_id: "building-2" }),
          ],
          can_manage: true,
        }),
      ),
    });
    const buildingApi = { list };
    const units = {
      list: () =>
        Promise.resolve({ items: [], next_cursor: null, can_manage: false }),
    };
    const unitApi = { setupLists: () => Promise.resolve(lists()) };
    const tree = (shown: string) => (
      <BuildingChoiceProvider
        buildingApi={buildingApi}
        propertyId="property-1"
        refreshKey={shown}
        unitApi={units}
      >
        <BuildingSwitch language="en" />
        <ParkingPage
          active={shown === "parking"}
          api={api}
          language="en"
          propertyId="property-1"
          unitApi={unitApi}
        />
      </BuildingChoiceProvider>
    );
    const view = render(tree("parking"));
    return {
      create,
      openPage: (shown: string) => {
        view.rerender(tree(shown));
      },
    };
  };

  /** A visit where the buildings can be read and the person chooses Building Two. */
  const visit = async (list: BuildingApi["list"]) => {
    window.localStorage.clear();
    const app = open(list);
    fireEvent.change(
      await screen.findByRole("combobox", { name: "Building" }),
      { target: { value: "building-2" } },
    );
    await settled();
    return app;
  };

  const openForm = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "New space" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Space number/), {
      target: { value: "P05" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Area/), {
      target: { value: "Back yard" },
    });
  };

  /** Presses Save and measures the building that the new space was sent with. */
  const savesIn = async (
    app: ReturnType<typeof open>,
    state: string,
    chosen: string,
    expected: string | null,
  ) => {
    const dialog = screen.queryByRole("dialog");
    expect
      .soft(dialog, `The New space window went away; ${state}`)
      .not.toBeNull();
    if (dialog === null) return;
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(app.create).toHaveBeenCalledTimes(1);
    });
    const sent = app.create.mock.calls[0]?.[1];
    const found = sent?.building_id ?? null;
    expect
      .soft(
        found,
        `New space was sent with ${found ?? "no building"}; ${chosen} was chosen (${state})`,
      )
      .toBe(expected);
    expect
      .soft(
        [sent?.unit_number, sent?.area].join(", "),
        `What was typed in New space was not kept (${state})`,
      )
      .toBe("P05, Back yard");
    await settled();
  };

  const listed = (state: string, expected: string[]) => {
    const found = rows().map((row) => row.cells[0]?.textContent);
    expect
      .soft(
        found,
        `Parking lists the wrong spaces: ${found.join(", ")} (${state})`,
      )
      .toEqual(expected);
  };

  /** Presses Save while no building is picked: nothing is sent, and the window asks for it. */
  const asksForBuilding = async (
    app: ReturnType<typeof open>,
    state: string,
  ) => {
    const dialog = screen.queryByRole("dialog");
    if (dialog !== null)
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await settled();
    const text = screen.queryByRole("dialog")?.textContent ?? "";
    const found = `sent ${String(app.create.mock.calls.length)} times, ${text.includes("Choose the building.") ? "asks" : "does not ask"} for the building`;
    expect
      .soft(
        found,
        `No building is picked, and Save of New space: ${found} (${state})`,
      )
      .toBe("sent 0 times, asks for the building");
  };

  it("TEST-FE-3011 (UX-45, DL-250, DL-253) with one building chosen, New space on Parking is sent with that building, and the list shows only its spaces, also when the list of buildings could not be read again, could not be read after a reload, or fails while the window is open; with All buildings Save asks for the building and sends nothing before, and with one building it is sent as before", async () => {
    let state = "the list of buildings was read";
    let app = await visit(good);
    listed(state, ["P02"]);
    await openForm();
    await savesIn(app, state, "Building Two", "building-2");
    cleanup();

    state = "the list of buildings failed after a page change";
    app = await visit(
      vi
        .fn<BuildingApi["list"]>()
        .mockImplementationOnce(good)
        .mockImplementation(broken),
    );
    app.openPage("home");
    app.openPage("parking");
    await settled();
    listed(state, ["P02"]);
    await openForm();
    await savesIn(app, state, "Building Two", "building-2");
    cleanup();

    state = "the list of buildings failed after a reload";
    await visit(good);
    cleanup();
    app = open(broken);
    await settled();
    listed(state, ["P02"]);
    await openForm();
    await savesIn(app, state, "Building Two", "building-2");
    cleanup();

    state =
      "the device keeps only the choice, and the list of buildings failed";
    window.localStorage.clear();
    window.localStorage.setItem(BUILDING_KEY, "building-2");
    app = open(broken);
    await settled();
    listed(state, ["P02"]);
    await openForm();
    await savesIn(app, state, "Building Two", "building-2");
    cleanup();

    state = "the list of buildings failed while the window was open";
    await visit(good);
    cleanup();
    let fail: (reason: Error) => void = () => undefined;
    app = open(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    await settled();
    await openForm();
    fail(new Error("offline"));
    await settled();
    await savesIn(app, state, "Building Two", "building-2");
    cleanup();

    // With All buildings the person says which one: a space cannot move to another one later.
    state = "the list of buildings was read";
    window.localStorage.clear();
    app = open(good);
    await settled();
    listed(state, ["P01", "P02"]);
    await openForm();
    await asksForBuilding(app, state);
    cleanup();

    // As today: with one building the server chooses it.
    state = "the business has one building";
    window.localStorage.clear();
    app = open(() => Promise.resolve({ items: [ONE], can_manage: false }));
    await settled();
    await openForm();
    await savesIn(app, state, "nothing", null);
  });

  it("TEST-FE-3015 (UX-42, UX-45, DL-250, DL-253) New space on Parking shows a Building box with two or more buildings and is sent with the building that the box shows; with All buildings the box starts empty and Save asks for a building; when the list of buildings could not be loaded, the box keeps the last good list, and a notice with Retry stands in the window and keeps what was typed; a building that was removed is asked again; Edit space shows no box, and a business with one building sees and reads nothing more", async () => {
    const THREE = building("building-3", "Building Three", 2);
    const BOTH = "Building One, Building Two";
    const PICK = "Choose a building";
    const READING = "Loading the list of buildings…";
    const OLD_LIST =
      "The list of buildings could not be loaded, so this list may be old. Press Retry.";

    const inWindow = () => {
      const dialog = screen.queryByRole("dialog");
      return dialog === null ? null : within(dialog);
    };
    const buildingBox = () =>
      inWindow()?.queryByLabelText<HTMLSelectElement>(/^Building/) ?? null;
    const retryButton = () =>
      inWindow()?.queryByRole("button", { name: "Retry" }) ?? null;

    /** The Building box of the window, and what the window says about the list of buildings. */
    const windowNow = () => {
      const box = buildingBox();
      const offered = [...(box?.options ?? [])]
        .filter((option) => option.value !== "")
        .map((option) => option.textContent)
        .join(", ");
      const text = screen.queryByRole("dialog")?.textContent ?? "";
      const said = [OLD_LIST, READING].filter((words) => text.includes(words));
      return `${box === null ? "no Building box" : `a Building box on "${box.selectedOptions[0]?.textContent ?? ""}" of ${offered}`}; ${said.length === 0 ? "no notice" : said.join(" and ")}; ${retryButton() === null ? "no Retry" : "Retry"}`;
    };
    const boxOn = (shown: string, notice = "", offered = BOTH) =>
      `a Building box on "${shown}" of ${offered}; ${notice === "" ? "no notice; no Retry" : `${notice}; Retry`}`;
    const NO_BOX = "no Building box; no notice; no Retry";

    const windowIs = (state: string, wanted: string, fault: string) => {
      const found = windowNow();
      expect
        .soft(
          found,
          `${fault} (${state}); expected "${wanted}"; found "${found}"`,
        )
        .toBe(wanted);
    };
    /** The Building box must be filled in, so its label says so before Save, as at Area. */
    const marked = (state: string) => {
      const markOf = (box: HTMLElement | null | undefined) => {
        const label = box?.id
          ? document.querySelector(`label[for="${box.id}"]`)
          : null;
        return label?.querySelector(".req")?.textContent ?? "no mark";
      };
      const found = `Area: ${markOf(inWindow()?.queryByLabelText(/^Area/))}; Building: ${markOf(buildingBox())}`;
      const wanted = "Area: Required; Building: Required";
      expect
        .soft(
          found,
          `New space does not say at the Building box that it must be filled in (${state}); expected "${wanted}"; found "${found}"`,
        )
        .toBe(wanted);
    };
    const pick = (id: string) => {
      const box = buildingBox();
      if (box !== null) fireEvent.change(box, { target: { value: id } });
    };
    /** Presses Retry in the window as a person does; false when there is none. */
    const pressRetry = async () => {
      const retry = retryButton();
      if (retry === null) return false;
      retry.focus();
      fireEvent.click(retry);
      await settled();
      return true;
    };
    /** A read of the buildings that answers or fails when the test says so. */
    const later = () => {
      let answer: (...items: Building[]) => void = () => undefined;
      let fail: () => void = () => undefined;
      const promise = new Promise<Awaited<ReturnType<typeof good>>>(
        (resolve, reject) => {
          answer = (...items) => {
            resolve({ items, can_manage: false });
          };
          fail = () => {
            reject(new Error("offline"));
          };
        },
      );
      return { read: () => promise, answer, fail };
    };
    /** Opens the app after a reload: the device keeps the good list and this choice. */
    const reopen = async (chosen: string, list: BuildingApi["list"]) => {
      await visit(good);
      if (chosen === "")
        fireEvent.change(screen.getByRole("combobox", { name: "Building" }), {
          target: { value: "" },
        });
      await settled();
      cleanup();
      const app = open(list);
      await settled();
      await openForm();
      return app;
    };

    const SILENT =
      "All buildings is chosen and New space shows no Building box: the space goes to the first building without a word";
    const NOT_NAMED =
      "Building Two is chosen and New space does not show the building that the space goes to";
    const FAILED =
      "The list of buildings could not be loaded and New space does not show the last good list with a notice and Retry";

    // ---- the list was read: All buildings, then one building ----
    let state = "the list of buildings was read";
    window.localStorage.clear();
    let app = open(good);
    await settled();
    await openForm();
    windowIs(state, boxOn(PICK), SILENT);
    marked("All buildings is chosen");
    await asksForBuilding(app, state);
    pick("building-2");
    await savesIn(app, state, "Building Two", "building-2");
    cleanup();

    app = await visit(good);
    await openForm();
    windowIs(state, boxOn("Building Two"), NOT_NAMED);
    marked("Building Two is chosen");
    pick("building-1");
    await savesIn(
      app,
      `${state}, and the person picks Building One in the window`,
      "Building Two",
      "building-1",
    );
    cleanup();

    // ---- a reload: the list is slow, and the device keeps the last good one ----
    state = "the list of buildings is still being read after a reload";
    app = await reopen("building-2", later().read);
    expect
      .soft(
        windowNow().split("; ")[0],
        `${NOT_NAMED} (${state}); found "${windowNow()}"`,
      )
      .toBe(boxOn("Building Two").split("; ")[0]);
    await savesIn(app, state, "Building Two", "building-2");
    cleanup();

    // ---- the read fails: Save stays on ----
    state = "the list of buildings failed after a reload";
    app = await reopen("building-2", broken);
    windowIs(state, boxOn("Building Two", OLD_LIST), FAILED);
    await savesIn(app, state, "Building Two", "building-2");
    cleanup();

    app = await reopen("", broken);
    windowIs(state, boxOn(PICK, OLD_LIST), FAILED);
    await asksForBuilding(app, state);
    pick("building-1");
    await savesIn(app, state, "Building One", "building-1");
    cleanup();

    // ---- Retry fails, then it works; what was typed stays ----
    const second = later();
    const third = later();
    let list = vi
      .fn<BuildingApi["list"]>()
      .mockImplementationOnce(broken)
      .mockImplementationOnce(second.read)
      .mockImplementation(third.read);
    app = await reopen("building-2", list);
    if (await pressRetry()) {
      state = "Retry reads the list of buildings";
      windowIs(state, boxOn("Building Two", READING), FAILED);
      expect
        .soft(document.activeElement, `The focus is lost (${state})`)
        .not.toBe(document.body);
      expect
        .soft(list.mock.calls.length, `The reads of the buildings (${state})`)
        .toBe(2);
      second.fail();
      await settled();
      state = "Retry failed";
      windowIs(state, boxOn("Building Two", OLD_LIST), FAILED);
      if (await pressRetry()) {
        third.answer(ONE, TWO);
        await settled();
        state = "Retry read the list of buildings";
        windowIs(state, boxOn("Building Two"), "The window is wrong");
        expect
          .soft(
            buildingBox() !== null && document.activeElement === buildingBox(),
            `The focus did not go to the Building box when the notice went (${state})`,
          )
          .toBe(true);
      }
      await savesIn(app, state, "Building Two", "building-2");
    }
    cleanup();

    // ---- the building in the box was removed: the box never jumps to another one ----
    const newer = later();
    app = await reopen(
      "building-2",
      vi
        .fn<BuildingApi["list"]>()
        .mockImplementationOnce(broken)
        .mockImplementation(newer.read),
    );
    if (await pressRetry()) {
      newer.answer(ONE, { ...TWO, removed: true }, THREE);
      await settled();
      state = "Retry read the list, and Building Two was removed";
      windowIs(
        state,
        boxOn(PICK, "", "Building One, Building Three"),
        "New space does not ask again for a building that was removed",
      );
      await asksForBuilding(app, state);
      pick("building-3");
      await savesIn(app, state, "Building Three", "building-3");
    }
    cleanup();

    // ---- Edit space, as today: its building cannot change ----
    state = "Edit space of P02";
    await visit(good);
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit space: P02" }),
    );
    await settled();
    windowIs(state, NO_BOX, "Edit space shows a Building box");
    cleanup();

    // ---- one building, as today: no box, no words and no more reads ----
    for (const [read, answer] of [
      [
        "the business has one building",
        () => Promise.resolve({ items: [ONE], can_manage: false }),
      ],
      ["the list of buildings failed for a business with one building", broken],
    ] as const) {
      window.localStorage.clear();
      list = vi.fn<BuildingApi["list"]>(answer);
      app = open(list);
      await settled();
      await openForm();
      windowIs(read, NO_BOX, "New space speaks of buildings");
      expect
        .soft(
          list.mock.calls.length,
          `New space reads the buildings more than today (${read})`,
        )
        .toBe(1);
      await savesIn(app, read, "nothing", null);
      cleanup();
    }
  });
});
