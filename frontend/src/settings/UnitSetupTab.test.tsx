import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  UnitConflictError,
  type UnitResource,
  type UnitSetupItem,
  type UnitSetupListKind,
  type UnitSetupLists,
} from "../unitClient";
import {
  type Building,
  BuildingChangedError,
  BuildingRefusedError,
} from "../buildingClient";
import { ParkingError } from "../parkingClient";
import { Icon } from "../shell/icons";
import { UnitSetupTab } from "./UnitSetupTab";

afterEach(() => {
  cleanup();
});

function item(
  kind: UnitSetupListKind,
  code: string,
  name: string,
  extra: Partial<UnitSetupItem> = {},
): UnitSetupItem {
  return {
    item_id: `${kind}-${code}`,
    list_kind: kind,
    code,
    name_en: name,
    name_km: null,
    sort_order: 0,
    removed: false,
    in_use: false,
    version: 1,
    feature_type_item_id: null,
    ...extra,
  };
}

const LISTS: UnitSetupLists = {
  lists: {
    FLOOR: [
      item("FLOOR", "F1", "Floor 1", { in_use: true, name_km: "ជាន់ទី 1" }),
      item("FLOOR", "F2", "Floor 2"),
    ],
    UNIT_TYPE: [
      item("UNIT_TYPE", "STUDIO", "Studio", { in_use: true }),
      item("UNIT_TYPE", "ONE_BEDROOM", "One Bedroom"),
    ],
    VIEW: [item("VIEW", "STREET", "Street", { in_use: true })],
    KITCHEN: [item("KITCHEN", "KITCHENETTE", "Kitchenette")],
    ROOM_FEATURE: [
      item("ROOM_FEATURE", "BALCONY", "Balcony", { in_use: true }),
    ],
    FEATURE_TYPE: [
      item("FEATURE_TYPE", "ROOM", "Room"),
      item("FEATURE_TYPE", "OUTDOOR", "Outdoor"),
    ],
    UNIT_FEATURE: [
      item("UNIT_FEATURE", "BEDROOM", "Bedroom", {
        feature_type_item_id: "FEATURE_TYPE-ROOM",
      }),
      item("UNIT_FEATURE", "TERRACE", "Terrace", {
        feature_type_item_id: "FEATURE_TYPE-OUTDOOR",
      }),
    ],
    ITEM_TYPE: [item("ITEM_TYPE", "KEYS", "Keys and remotes")],
    PARKING_TYPE: [],
  },
  can_manage: true,
};

function unit(no: string, extra: Partial<UnitResource> = {}): UnitResource {
  return {
    unit_id: `unit-${no}`,
    property_id: "property-1",
    unit_number: no,
    floor: "1",
    floor_item_id: "FLOOR-F1",
    unit_type: "STUDIO",
    status: "VACANT",
    version: 1,
    current_reservation: null,
    current_lease: null,
    current_occupancy: null,
    active_meter_summary: null,
    operational_alerts: [],
    size_square_metres: null,
    bedrooms: null,
    bathrooms: null,
    view_item_id: "VIEW-STREET",
    kitchen_item_id: null,
    notes: null,
    room_feature_ids: ["ROOM_FEATURE-BALCONY"],
    features: [{ item_id: "UNIT_FEATURE-BEDROOM", count: 2 }],
    ...extra,
  };
}

function apiOf(
  lists: () => Promise<UnitSetupLists> = () => Promise.resolve(LISTS),
) {
  return {
    list: vi.fn(() =>
      Promise.resolve({
        items: [unit("U101"), unit("U102", { room_feature_ids: [] })],
        next_cursor: null,
        can_manage: true,
      }),
    ),
    setupLists: vi.fn(lists),
    createSetupItem: vi.fn((_: string, source: Partial<UnitSetupItem>) =>
      Promise.resolve(item("VIEW", "X", source.name_en ?? "")),
    ),
    updateSetupItem: vi.fn((current: UnitSetupItem) =>
      Promise.resolve(current),
    ),
    removeSetupItem: vi.fn((current: UnitSetupItem) =>
      Promise.resolve({ ...current, removed: true }),
    ),
  };
}

/** The move-out cleaning rates: every Unit Type has one unless named in `noRate`. */
function cleaningOf(noRate: string[] = []) {
  return {
    read: vi.fn(() =>
      Promise.resolve({
        cleaning_rates: [],
        unit_types: LISTS.lists.UNIT_TYPE.map((type) => ({
          code: type.code,
          name_en: type.name_en,
          name_km: type.name_km,
          units: 0,
          cleaning_rate_id: noRate.includes(type.code) ? null : "rate-1",
        })),
        can_manage: true,
      }),
    ),
    add: vi.fn(() => Promise.resolve({})),
    change: vi.fn(() => Promise.resolve({})),
    remove: vi.fn(() => Promise.resolve({})),
  };
}

function building(
  id: string,
  name: string,
  extra: Partial<Building> = {},
): Building {
  return {
    building_id: id,
    property_id: "property-1",
    name_en: name,
    name_km: null,
    address_text: null,
    description: null,
    takes_short_stays: false,
    sort_order: 0,
    removed: false,
    unit_count: 0,
    version: 1,
    ...extra,
  };
}

const CHETANA = building("building-1", "CHETANA Residence", {
  address_text: "Street 1, Phnom Penh",
  takes_short_stays: true,
  unit_count: 2,
});

function buildingsOf(items: Building[] = [CHETANA], canManage = true) {
  return {
    list: vi.fn(() => Promise.resolve({ items, can_manage: canManage })),
    create: vi.fn((_propertyId: string, source: Partial<Building>) =>
      Promise.resolve(building("building-2", source.name_en ?? "", source)),
    ),
    update: vi.fn((current: Building, source: Partial<Building>) =>
      Promise.resolve({ ...current, ...source, version: current.version + 1 }),
    ),
    remove: vi.fn((current: Building) =>
      Promise.resolve({ ...current, removed: true }),
    ),
    moveUnit: vi.fn(),
  };
}

function show(
  api = apiOf(),
  language: "en" | "km" = "en",
  cleaning = cleaningOf(),
  buildings = buildingsOf(),
) {
  render(
    <UnitSetupTab
      active
      api={api}
      buildings={buildings}
      cleaning={cleaning}
      language={language}
      propertyId="property-1"
    />,
  );
  return api;
}

const list = (name: string) => screen.getByRole("region", { name });

/** V1.1 rework part 1: the lists are tabs; one list shows at a time. */
async function openTab(name: string) {
  fireEvent.click(await screen.findByRole("button", { name, pressed: false }));
  return screen.findByRole("region", { name });
}

describe("Settings: Unit setup", () => {
  it("TEST-FE-940 shows the lists as tabs Floors, Unit Types, Unit features and Views with how many Units use each item; an item in use offers no Remove; Floors have no Edit (V1.1 rework part 1: no Feature types or Item types)", async () => {
    const api = show();
    // DL-250: Buildings is the first list and shows first.
    await screen.findByRole("region", { name: "Buildings" });
    const tabs = within(
      screen.getByRole("group", { name: "Unit setup lists" }),
    ).getAllByRole("button");
    expect(tabs[0]?.getAttribute("aria-pressed")).toBe("true");
    const floors = await openTab("Floors");
    expect(api.setupLists).toHaveBeenCalledWith("property-1");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Buildings",
      "Floors",
      "Unit Types",
      "Parking Types",
      "Unit features",
      "Views",
    ]);
    expect(tabs[1]?.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getAllByRole("region")).toHaveLength(1);
    for (const gone of [
      "Kitchens",
      "Room features",
      "Feature types",
      "Item types",
    ]) {
      expect(screen.queryByRole("button", { name: gone })).toBeNull();
    }
    const [first, second] = within(floors).getAllByRole("listitem");
    if (first === undefined || second === undefined) throw new Error("rows");
    const rows = [first, second];
    expect(rows[0]?.textContent).toContain("Floor 12 Units");
    expect(within(first).queryByRole("button")).toBeNull();
    expect(
      within(second).getByRole("button", {
        name: "Remove: Floor 2",
      }),
    ).toBeTruthy();
    expect(rows[1]?.textContent).toContain("No Units yet");

    const features = await openTab("Unit features");
    const [header, bedroom, terrace] = within(features).getAllByRole("row");
    expect(
      within(header ?? features)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Order", "Name", "Khmer", "Units", "Edit"]);
    expect(
      within(bedroom ?? features)
        .getAllByRole("cell")
        .slice(0, 4)
        .map((cell) => cell.textContent),
    ).toEqual(["1", "Bedroom", "", "2"]);
    expect(terrace?.textContent).toContain("Terrace");
    // The type a feature had before is not shown any more.
    expect(features.textContent).not.toContain("Outdoor");
    expect(
      within(features).queryByRole("button", { name: "Remove: Bedroom" }),
    ).toBeNull();
    expect(
      within(features).getByRole("button", { name: "Remove: Terrace" }),
    ).toBeTruthy();
    expect(features.textContent).toContain("A Unit feature is always a place");

    const types = await openTab("Unit Types");
    expect(
      within(types).getByRole("button", { name: "Edit: Studio" }),
    ).toBeTruthy();
    expect(types.textContent).toContain(
      "Rename keeps every Unit of this type.",
    );
    expect(list("Unit Types")).toBe(types);
  });

  it("TEST-FE-941 Add asks a name (and checks it is not in the list yet), a Floor asks its number; Edit renames; Remove asks first; the lists are read again", async () => {
    const api = show();
    await openTab("Views");
    fireEvent.click(screen.getByRole("button", { name: "Add: View" }));
    let dialog = screen.getByRole("dialog", { name: "Add · View" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Enter a name.")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Name in English/), {
      target: { value: "street" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      within(dialog).getByText('"street" is already in the list.'),
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Name in English/), {
      target: { value: " Courtyard " },
    });
    fireEvent.change(within(dialog).getByLabelText("Name in Khmer"), {
      target: { value: "ទីធ្លា" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(api.createSetupItem).toHaveBeenCalledWith("property-1", {
      list_kind: "VIEW",
      name_en: "Courtyard",
      name_km: "ទីធ្លា",
    });
    expect(api.setupLists).toHaveBeenCalledTimes(2);

    await openTab("Floors");
    fireEvent.click(screen.getByRole("button", { name: "Add: Floor" }));
    dialog = screen.getByRole("dialog", { name: "Add · Floor" });
    fireEvent.change(within(dialog).getByLabelText("Floor number"), {
      target: { value: "1" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      within(dialog).getByText('"Floor 1" is already in the list.'),
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Floor number"), {
      target: { value: "120" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      within(dialog).getByText("Enter a floor number from 0 to 99."),
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Floor number"), {
      target: { value: "3" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    expect(api.createSetupItem).toHaveBeenLastCalledWith("property-1", {
      list_kind: "FLOOR",
      name_en: "Floor 3",
      name_km: "ជាន់ទី 3",
      sort_order: 30,
    });

    await openTab("Unit Types");
    fireEvent.click(screen.getByRole("button", { name: "Edit: One Bedroom" }));
    dialog = screen.getByRole("dialog", { name: "Edit · Unit Type" });
    fireEvent.change(within(dialog).getByLabelText(/Name in English/), {
      target: { value: "One Bedroom Deluxe" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    expect(api.updateSetupItem).toHaveBeenCalledWith(LISTS.lists.UNIT_TYPE[1], {
      name_en: "One Bedroom Deluxe",
      name_km: null,
    });

    await openTab("Unit features");
    fireEvent.click(screen.getByRole("button", { name: "Remove: Terrace" }));
    dialog = screen.getByRole("dialog", { name: "Remove · Terrace" });
    expect(dialog.textContent).toContain(
      "Remove Terrace? This cannot be undone. Records made before keep it.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Terrace removed.")).toBeTruthy();
    expect(api.removeSetupItem).toHaveBeenCalledWith(
      LISTS.lists.UNIT_FEATURE[1],
    );
  });

  it("TEST-FE-1124 a Unit feature is added and renamed with no Feature type (V1.1 rework part 1)", async () => {
    const api = show();
    await openTab("Unit features");
    fireEvent.click(screen.getByRole("button", { name: "Add: Unit feature" }));
    let dialog = screen.getByRole("dialog", { name: "Add · Unit feature" });
    expect(within(dialog).queryByLabelText(/Feature type/)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/Name in English/), {
      target: { value: "Cabinet" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    expect(api.createSetupItem).toHaveBeenCalledWith("property-1", {
      list_kind: "UNIT_FEATURE",
      name_en: "Cabinet",
      name_km: null,
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit: Terrace" }));
    dialog = screen.getByRole("dialog", { name: "Edit · Unit feature" });
    expect(within(dialog).queryByLabelText(/Feature type/)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/Name in English/), {
      target: { value: "Pallet Racking" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    // The type kept from before is not sent, so it stays as it was.
    expect(api.updateSetupItem).toHaveBeenCalledWith(
      LISTS.lists.UNIT_FEATURE[1],
      { name_en: "Pallet Racking", name_km: null },
    );
  });

  it("TEST-FE-942 a change refused because the list changed says so and reads again; without the right to change, the lists show with no buttons; a failed read offers Retry", async () => {
    const api = apiOf();
    api.removeSetupItem.mockRejectedValueOnce(new UnitConflictError());
    show(api);
    await openTab("Floors");
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove: Floor 2" }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Remove",
      }),
    );
    expect(
      await screen.findByText(
        "Someone changed this list, or a Unit now uses the item. The lists were read again; check and try again.",
      ),
    ).toBeTruthy();
    expect(api.setupLists).toHaveBeenCalledTimes(2);
    // The form held the old version, so it closed; a second try starts from the new lists.
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove: Floor 2" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Remove",
      }),
    );
    expect(await screen.findByText("Floor 2 removed.")).toBeTruthy();
    expect(api.removeSetupItem).toHaveBeenCalledTimes(2);
    cleanup();

    // A Floor moved over from the old Unit records is named by its number alone.
    const moved = apiOf(() =>
      Promise.resolve({
        ...LISTS,
        lists: { ...LISTS.lists, FLOOR: [item("FLOOR", "F003", "3")] },
      }),
    );
    show(moved);
    await openTab("Floors");
    fireEvent.click(await screen.findByRole("button", { name: "Add: Floor" }));
    fireEvent.change(screen.getByLabelText("Floor number"), {
      target: { value: "3" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText('"Floor 3" is already in the list.')).toBeTruthy();
    expect(moved.createSetupItem).not.toHaveBeenCalled();
    cleanup();

    show(apiOf(() => Promise.resolve({ ...LISTS, can_manage: false })));
    await openTab("Floors");
    // Only the six list tabs are buttons.
    expect(screen.queryAllByRole("button")).toHaveLength(6);
    await openTab("Unit features");
    expect(screen.queryAllByRole("button")).toHaveLength(6);
    expect(
      screen.getByText(
        "You can read these lists. Only the Owner or a user the Owner allows can change them.",
      ),
    ).toBeTruthy();
    cleanup();

    let fail = true;
    const flaky = apiOf(() =>
      fail ? Promise.reject(new Error("down")) : Promise.resolve(LISTS),
    );
    show(flaky);
    const retry = await screen.findByRole("button", { name: "Retry" });
    fail = false;
    fireEvent.click(retry);
    expect(await openTab("Floors")).toBeTruthy();
  });

  it("TEST-FE-943 Khmer shows the Khmer list names and the mock-up words; without the Units list an item shows only that a Unit uses it", async () => {
    const api = apiOf();
    api.list.mockRejectedValue(new Error("no units.read"));
    show(api, "km");
    const floors = await openTab("ជាន់");
    expect(floors.textContent).toContain("ជាន់ទី 1");
    expect(floors.textContent).toContain("បន្ទប់កំពុងប្រើ");
    expect(floors.textContent).toContain("មិនទាន់មានបន្ទប់");
  });

  it("TEST-FE-1006 a Unit Type with no move-out cleaning rate shows a No cleaning rate chip; when the rates cannot be read no chip shows", async () => {
    show(apiOf(), "en", cleaningOf(["ONE_BEDROOM"]));
    const types = await openTab("Unit Types");
    const one = within(types).getByText("One Bedroom").closest("li");
    await within(one ?? types).findByText("No cleaning rate");
    const studio = within(types).getByText("Studio").closest("li");
    expect(within(studio ?? types).queryByText("No cleaning rate")).toBeNull();
    cleanup();
    const failing = cleaningOf(["ONE_BEDROOM"]);
    failing.read.mockImplementation(() => Promise.reject(new Error("down")));
    show(apiOf(), "en", failing);
    const again = await openTab("Unit Types");
    expect(within(again).queryByText("No cleaning rate")).toBeNull();
  });

  it("TEST-FE-2307 Buildings lists each building with its Khmer name, address, Short stays and Units; only an empty building, when there are two or more, offers Remove (DL-250)", async () => {
    const empty = building("building-2", "Building Two", { name_km: "អគារ ២" });
    show(apiOf(), "en", cleaningOf(), buildingsOf([CHETANA, empty]));
    const region = await screen.findByRole("region", { name: "Buildings" });
    const [header, first, second] = within(region).getAllByRole("row");
    expect(
      within(header ?? region)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Name", "Khmer", "Address", "Short stays", "Units", "Edit"]);
    expect(
      within(first ?? region)
        .getAllByRole("cell")
        .slice(0, 5)
        .map((cell) => cell.textContent),
    ).toEqual(["CHETANA Residence", "", "Street 1, Phnom Penh", "Yes", "2"]);
    expect(
      within(second ?? region)
        .getAllByRole("cell")
        .slice(0, 5)
        .map((cell) => cell.textContent),
    ).toEqual(["Building Two", "អគារ ២", "Not set", "No", "0"]);
    expect(
      screen.queryByRole("button", { name: "Remove: CHETANA Residence" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Remove: Building Two" }),
    ).toBeTruthy();
    expect(region.textContent).toContain(
      "Building names show in the app only when there are two or more buildings.",
    );
    cleanup();

    // The only building always stays, even with no Units.
    show(
      apiOf(),
      "en",
      cleaningOf(),
      buildingsOf([{ ...CHETANA, unit_count: 0 }]),
    );
    await screen.findByRole("region", { name: "Buildings" });
    expect(
      screen.queryByRole("button", { name: "Remove: CHETANA Residence" }),
    ).toBeNull();
  });

  it("TEST-FE-2308 Add building asks a name, refuses a name another building has, and saves the address, description and Short stays; Edit saves the changes; the buildings are read again (DL-250)", async () => {
    const buildings = buildingsOf();
    show(apiOf(), "en", cleaningOf(), buildings);
    fireEvent.click(
      await screen.findByRole("button", { name: "Add: Building" }),
    );
    let dialog = screen.getByRole("dialog", { name: "Add · Building" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Enter a name.")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Name in English/), {
      target: { value: " chetana residence " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      within(dialog).getByText("Another building already has this name."),
    ).toBeTruthy();
    expect(buildings.create).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/Name in English/), {
      target: { value: "  Building Two " },
    });
    fireEvent.change(within(dialog).getByLabelText("Name in Khmer"), {
      target: { value: "អគារ ២" },
    });
    fireEvent.change(within(dialog).getByLabelText("Address"), {
      target: { value: " Street 2 " },
    });
    fireEvent.click(
      within(dialog).getByLabelText(
        "Takes short stays (daily and weekly guests)",
      ),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(buildings.create).toHaveBeenCalledWith("property-1", {
      name_en: "Building Two",
      name_km: "អគារ ២",
      address_text: "Street 2",
      description: null,
      takes_short_stays: true,
    });
    expect(buildings.list).toHaveBeenCalledTimes(2);

    fireEvent.click(
      screen.getByRole("button", { name: "Edit: CHETANA Residence" }),
    );
    dialog = screen.getByRole("dialog", {
      name: "Edit · CHETANA Residence",
    });
    expect(
      within(dialog).getByLabelText<HTMLTextAreaElement>("Address").value,
    ).toBe("Street 1, Phnom Penh");
    expect(
      within(dialog).getByLabelText<HTMLInputElement>(
        "Takes short stays (daily and weekly guests)",
      ).checked,
    ).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Description"), {
      target: { value: "The first building" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    expect(buildings.update).toHaveBeenCalledWith(CHETANA, {
      name_en: "CHETANA Residence",
      name_km: null,
      address_text: "Street 1, Phnom Penh",
      description: "The first building",
      takes_short_stays: true,
    });
  });

  it("TEST-FE-2309 Remove building asks first; a building that got Units meanwhile is refused and says so; a building someone changed first closes the form and reads again (DL-250)", async () => {
    const empty = building("building-2", "Building Two");
    const buildings = buildingsOf([CHETANA, empty]);
    buildings.remove.mockRejectedValueOnce(new BuildingRefusedError());
    show(apiOf(), "en", cleaningOf(), buildings);
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove: Building Two" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Remove · Building Two",
    });
    expect(dialog.textContent).toContain("This cannot be undone.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    expect(
      await within(dialog).findByText(
        "This building still has Units, so it cannot be removed.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Building Two removed.")).toBeTruthy();
    expect(buildings.remove).toHaveBeenCalledTimes(2);
    cleanup();

    const changed = buildingsOf();
    changed.update.mockRejectedValueOnce(new BuildingChangedError());
    show(apiOf(), "en", cleaningOf(), changed);
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit: CHETANA Residence" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "Someone changed this building first. The buildings were read again; check and try again.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(changed.list).toHaveBeenCalledTimes(2);
  });

  it("TEST-FE-2310 without the right to change, Buildings shows with no buttons and says so; a failed read offers Retry; Khmer shows the Khmer words (DL-250)", async () => {
    show(apiOf(), "en", cleaningOf(), buildingsOf([CHETANA], false));
    const region = await screen.findByRole("region", { name: "Buildings" });
    expect(within(region).queryAllByRole("button")).toHaveLength(0);
    expect(
      screen.getByText(
        "You can read the buildings. Only the Owner or a user the Owner allows can change them.",
      ),
    ).toBeTruthy();
    cleanup();

    let fail = true;
    const flaky = buildingsOf();
    flaky.list.mockImplementation(() =>
      fail
        ? Promise.reject(new Error("down"))
        : Promise.resolve({ items: [CHETANA], can_manage: true }),
    );
    show(apiOf(), "en", cleaningOf(), flaky);
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(
      screen.getByText(
        "The buildings could not be loaded. Check the connection and try again.",
      ),
    ).toBeTruthy();
    fail = false;
    fireEvent.click(retry);
    expect(
      await screen.findByRole("region", { name: "Buildings" }),
    ).toBeTruthy();
    cleanup();

    show(apiOf(), "km");
    const khmer = await screen.findByRole("region", { name: "អគារ" });
    expect(khmer.textContent).toContain("ស្នាក់នៅរយៈពេលខ្លី");
    expect(khmer.textContent).toContain("បាទ/ចាស");
  });

  it("TEST-FE-2335 Unit Types and Parking Types show a price a month; Price saves a new price or clears it with an empty box, refuses a wrong amount, and a price someone changed first reads the lists again (DL-253)", async () => {
    const priced: UnitSetupLists = {
      ...LISTS,
      lists: {
        ...LISTS.lists,
        UNIT_TYPE: [
          item("UNIT_TYPE", "STUDIO", "Studio", {
            in_use: true,
            default_monthly_rent_usd_cents: 40_000,
          }),
        ],
        PARKING_TYPE: [
          item("PARKING_TYPE", "COVERED", "Covered car", {
            in_use: true,
            default_monthly_rent_usd_cents: 3500,
          }),
          item("PARKING_TYPE", "MOTORBIKE", "Motorbike area", {
            default_monthly_rent_usd_cents: null,
          }),
        ],
      },
    };
    const setTypePrice = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new ParkingError("CHANGED"));
    const api = apiOf(() => Promise.resolve(priced));
    render(
      <UnitSetupTab
        active
        api={api}
        buildings={buildingsOf()}
        cleaning={cleaningOf()}
        language="en"
        prices={{ setTypePrice }}
        propertyId="property-1"
      />,
    );
    const types = await openTab("Unit Types");
    expect(types).toHaveTextContent("$400.00 a month");
    const parking = await openTab("Parking Types");
    expect(
      within(parking)
        .getAllByTestId("type-price")
        .map((price) => price.textContent),
    ).toEqual(["$35.00 a month", "No price"]);
    // A Parking Type in use has no Remove.
    expect(
      within(parking).queryByRole("button", { name: "Remove: Covered car" }),
    ).toBeNull();
    expect(parking).toHaveTextContent("Used by a Unit");

    fireEvent.click(
      within(parking).getByRole("button", { name: "Price: Motorbike area" }),
    );
    let dialog = await screen.findByRole("dialog");
    const box = within(dialog).getByLabelText("Price a month (USD)");
    fireEvent.change(box, { target: { value: "five" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText(
        "Enter an amount, such as 35.00, or leave it empty.",
      ),
    ).toBeInTheDocument();
    expect(setTypePrice).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(setTypePrice).toHaveBeenCalledWith(
        priced.lists.PARKING_TYPE[1],
        500,
      );
    });
    expect(
      await screen.findByText("The price of Motorbike area was saved."),
    ).toBeInTheDocument();

    fireEvent.click(
      await screen.findByRole("button", { name: "Price: Covered car" }),
    );
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Price a month (USD)")).toHaveValue(
      "35.00",
    );
    expect(
      within(dialog).getByText(
        "With no price, the Units and spaces that used it keep their last price as their own.",
      ),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Price a month (USD)"), {
      target: { value: "" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(setTypePrice).toHaveBeenLastCalledWith(
        priced.lists.PARKING_TYPE[0],
        null,
      );
    });

    const reads = api.setupLists.mock.calls.length;
    fireEvent.click(
      await screen.findByRole("button", { name: "Price: Covered car" }),
    );
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "Someone changed this list, or a Unit now uses the item. The lists were read again; check and try again.",
      ),
    ).toBeInTheDocument();
    expect(api.setupLists.mock.calls.length).toBeGreaterThan(reads);
  });

  it("TEST-FE-3026 in the tables of Buildings and Unit features each step is a sign alone: the pen for Edit and the x for Remove, with the step as its tooltip and the step with the record as its name; a press opens the dialog of that record (UX-60, DL-446)", async () => {
    const drawing = (name: "pen" | "x") => {
      const { container, unmount } = render(<Icon name={name} />);
      const lines = container.querySelector("svg")?.innerHTML;
      unmount();
      return lines;
    };
    const signs = { Edit: drawing("pen"), Remove: drawing("x") };
    show(
      apiOf(),
      "en",
      cleaningOf(),
      buildingsOf([CHETANA, building("building-2", "Building Two")]),
    );
    await screen.findByRole("region", { name: "Buildings" });

    const problems: string[] = [];
    const check = (
      listName: string,
      step: "Edit" | "Remove",
      record: string,
      dialogName: string,
    ) => {
      const name = `${step}: ${record}`;
      const button = within(list(listName)).getByRole("button", { name });
      const say = (problem: string) => {
        problems.push(`${listName}: "${name}" ${problem} (UX-60)`);
      };
      const words = button.textContent;
      if (words !== "") say(`shows the words "${words}", not a sign alone`);
      else if (button.querySelector("svg")?.innerHTML !== signs[step])
        say(`does not show the sign "${step === "Edit" ? "pen" : "x"}"`);
      if (button.title !== step)
        say(`has the tooltip "${button.title}", not "${step}"`);
      fireEvent.click(button);
      const dialog = screen.getByRole("dialog", { name: dialogName });
      if (step === "Edit")
        expect(
          within(dialog).getByLabelText<HTMLInputElement>(/Name in English/)
            .value,
        ).toBe(record);
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog")).toBeNull();
    };

    check("Buildings", "Edit", "CHETANA Residence", "Edit · CHETANA Residence");
    check("Buildings", "Edit", "Building Two", "Edit · Building Two");
    check("Buildings", "Remove", "Building Two", "Remove · Building Two");
    await openTab("Unit features");
    check("Unit features", "Edit", "Bedroom", "Edit · Unit feature");
    check("Unit features", "Edit", "Terrace", "Edit · Unit feature");
    check("Unit features", "Remove", "Terrace", "Remove · Terrace");
    expect(problems, problems.join("\n")).toEqual([]);
  });
});
