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

import {
  type Building,
  type BuildingApi,
  BuildingRefusedError,
  BuildingRequestError,
  buildingApi as realBuildingApi,
} from "../buildingClient";
import type { InvoiceApi, InvoiceResource } from "../invoiceClient";
import {
  type LeaseApi,
  type LeaseResource,
  leaseApi as realLeaseApi,
} from "../leaseClient";
import {
  type ReservationApi,
  type ReservationResource,
  reservationApi as realReservationApi,
} from "../reservationClient";
import { serviceSettingsApi as realServicesApi } from "../settings/serviceSettingsClient";
import { detailFromHash, hashForPage, pageFromHash } from "../shell/navigation";
import {
  UnitApi,
  UnitConflictError,
  UnitInUseError,
  UnitInvalidError,
  UnitInventory,
  UnitResource,
  UnitSetupItem,
  UnitSetupListKind,
  UnitSetupLists,
  UnitTimelineEvent,
  unitApi as realUnitApi,
} from "../unitClient";
import type { UtilityMeter, UtilityRate } from "../utilityClient";
import type { RentTermsServicesApi } from "./RentTerms";
import {
  BuildingChoiceProvider,
  BuildingSwitch,
} from "../shell/buildingChoice";
import { UnitsPage } from "./UnitsPage";
import type { UtilityPricesApi } from "./UtilityPrices";

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

beforeEach(() => {
  window.location.hash = "#/units";
});

function setupItem(
  list_kind: UnitSetupListKind,
  code: string,
  name_en: string,
  removed = false,
): UnitSetupItem {
  return {
    item_id: `${list_kind}-${code}`,
    list_kind,
    code,
    name_en,
    name_km: null,
    sort_order: 10,
    removed,
    in_use: false,
    version: 1,
    feature_type_item_id:
      list_kind === "UNIT_FEATURE" ? "FEATURE_TYPE-ROOM" : null,
  };
}

const lists: UnitSetupLists = {
  lists: {
    FLOOR: [
      setupItem("FLOOR", "F001", "1"),
      setupItem("FLOOR", "F002", "2"),
      setupItem("FLOOR", "F009", "Old roof", true),
    ],
    UNIT_TYPE: [
      setupItem("UNIT_TYPE", "STUDIO", "Studio"),
      setupItem("UNIT_TYPE", "ONE_BEDROOM", "1 bedroom"),
      setupItem("UNIT_TYPE", "PENTHOUSE", "Penthouse", true),
    ],
    VIEW: [setupItem("VIEW", "RIVER", "River view")],
    KITCHEN: [],
    ROOM_FEATURE: [setupItem("ROOM_FEATURE", "BALCONY", "Balcony")],
    FEATURE_TYPE: [setupItem("FEATURE_TYPE", "ROOM", "Room")],
    UNIT_FEATURE: [
      setupItem("UNIT_FEATURE", "BEDROOM", "Bedroom"),
      setupItem("UNIT_FEATURE", "MAIN_ROOM", "Main room"),
    ],
    ITEM_TYPE: [],
    PARKING_TYPE: [],
  },
  can_manage: false,
};

function unit(
  number: string,
  overrides: Partial<UnitResource> = {},
): UnitResource {
  return {
    unit_id: `unit-${number}`,
    property_id: "property-1",
    unit_number: number,
    floor: "1",
    floor_item_id: "FLOOR-F001",
    unit_type: "STUDIO",
    status: "VACANT",
    version: 2,
    size_square_metres: "36.00",
    features: [{ item_id: "UNIT_FEATURE-BEDROOM", count: 1 }],
    bedrooms: 1,
    bathrooms: 1,
    view_item_id: "VIEW-RIVER",
    kitchen_item_id: null,
    notes: null,
    room_feature_ids: ["ROOM_FEATURE-BALCONY"],
    current_reservation: null,
    current_lease: null,
    current_occupancy: null,
    active_meter_summary: null,
    operational_alerts: [],
    can_manage: true,
    ...overrides,
  };
}

const u101 = unit("U101", { status: "OCCUPIED" });
const u102 = unit("U102", { status: "RESERVED", unit_type: "ONE_BEDROOM" });
const u201 = unit("U201", { floor: "2", floor_item_id: "FLOOR-F002" });
const u202 = unit("U202", {
  floor: "2",
  floor_item_id: "FLOOR-F002",
  status: "UNDER_MAINTENANCE",
});
const units = [u101, u102, u201, u202];

function lease(overrides: Partial<LeaseResource> = {}): LeaseResource {
  return {
    lease_id: "lease-1",
    property_id: "property-1",
    unit_id: "unit-U101",
    unit_number: "U101",
    primary_tenant_id: "customer-1",
    primary_tenant_name: "Sok Dara",
    status: "SIGNED",
    start_date: "2026-01-01",
    end_date: "2099-12-31",
    monthly_rent_usd_cents: 45000,
    predecessor_lease_id: null,
    signed_at: "2025-12-20T03:00:00Z",
    terminated_at: null,
    actual_termination_date: null,
    version: 1,
    created_at: "2025-12-19T03:00:00Z",
    pet_deposit_required: false,
    pet_description: null,
    security_deposit_id: null,
    planned_occupant_customer_ids: [],
    planned_occupants: [],
    service_terms: [],
    signers: [
      {
        signer_id: "signer-1",
        customer_id: "customer-1",
        customer_name: "Sok Dara",
        is_primary_tenant: true,
        signed_at: null,
        added_at: "2025-12-19T03:00:00Z",
      },
      {
        signer_id: "signer-2",
        customer_id: "customer-2",
        customer_name: "Chan Vanna",
        is_primary_tenant: false,
        signed_at: null,
        added_at: "2025-12-19T03:00:00Z",
      },
    ],
    occupancies: [
      {
        occupancy_id: "occupancy-1",
        customer_id: "customer-1",
        customer_name: "Sok Dara",
        move_in_date: "2026-01-01",
        move_out_date: null,
        version: 1,
      },
    ],
    timeline: [],
    timeline_next_cursor: null,
    can_edit: false,
    can_manage_signers: false,
    can_sign: false,
    can_terminate: false,
    can_move_in: false,
    can_renew: false,
    ...overrides,
  };
}

const reservation = {
  reservation_id: "reservation-1",
  property_id: "property-1",
  unit_id: "unit-U102",
  unit_number: "U102",
  customer_id: "customer-3",
  customer_name: "Lim Srey",
  reservation_date: "2026-10-20",
  original_expiration_date: "2026-11-03",
  effective_expiration_date: "2026-11-03",
  agreed_monthly_rent_usd_cents: 38000,
  status: "ACTIVE",
  version: 1,
  deposit_id: "deposit-1",
  deposit_required_usd_cents: 10000,
  deposit_received_usd_cents: 10000,
  deposit_outcome_state: "HELD",
  cancellation_reason_code: null,
  cancellation_responsibility: null,
  resulting_lease_id: null,
  extension_notice: null,
  can_extend: true,
  can_cancel: true,
  receipts: [],
  lifecycle_events: [],
} as unknown as ReservationResource;

const inventory: UnitInventory = {
  unit_id: "unit-U201",
  record_number: 0,
  recorded_at: null,
  recorded_by: null,
  lines: [],
  counts: {},
  can_manage: true,
};

function unitApi(overrides: Partial<UnitApi> = {}): UnitApi {
  return {
    list: vi.fn().mockResolvedValue({
      items: units,
      next_cursor: null,
      can_manage: true,
    }),
    get: vi.fn((unitId: string) =>
      Promise.resolve(units.find((entry) => entry.unit_id === unitId) ?? u101),
    ),
    create: vi.fn().mockResolvedValue(unit("U107")),
    update: vi.fn().mockResolvedValue(unit("U201", { version: 3 })),
    timeline: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    setupLists: vi.fn().mockResolvedValue(lists),
    createSetupItem: vi.fn(),
    updateSetupItem: vi.fn(),
    removeSetupItem: vi.fn(),
    inventory: vi.fn().mockResolvedValue(inventory),
    saveInventory: vi.fn(),
    inventoryItems: vi.fn().mockResolvedValue([]),
    setRentTerms: vi.fn(),
    setFeatures: vi.fn(),
    setForRent: vi.fn(),
    ...overrides,
  };
}

function leaseApi(list = vi.fn()): LeaseApi {
  list.mockImplementation((_: string, filters: { unit_id?: string } = {}) =>
    Promise.resolve({
      items:
        filters.unit_id === undefined
          ? [lease()]
          : [lease()].filter((entry) => entry.unit_id === filters.unit_id),
      next_cursor: null,
      can_create: true,
    }),
  );
  return { list } as unknown as LeaseApi;
}

function reservationApi(
  list = vi.fn().mockResolvedValue({
    items: [reservation],
    next_cursor: null,
    can_create: true,
  }),
): ReservationApi {
  return { list } as unknown as ReservationApi;
}

const RATES: UtilityRate[] = [
  {
    id: "rate-el-1",
    utility_type: "ELECTRICITY",
    measurement_unit_code: "KWH",
    rate_usd_per_unit: "0.2500",
    effective_date: "2025-01-24",
    notice_at: "2024-12-20T02:00:00Z",
    notice_evidence: "Notice board",
    source_memo: null,
  },
  {
    id: "rate-el-2",
    utility_type: "ELECTRICITY",
    measurement_unit_code: "KWH",
    rate_usd_per_unit: "0.3000",
    effective_date: "2099-01-24",
    notice_at: "2098-12-20T02:00:00Z",
    notice_evidence: "Notice board",
    source_memo: null,
  },
  {
    id: "rate-wa-1",
    utility_type: "WATER",
    measurement_unit_code: "M3",
    rate_usd_per_unit: "0.7500",
    effective_date: "2025-01-24",
    notice_at: "2024-12-20T02:00:00Z",
    notice_evidence: "Notice board",
    source_memo: null,
  },
];

function utilityApi(meters: Partial<UtilityMeter>[] = []): UtilityPricesApi & {
  loadMeters: ReturnType<typeof vi.fn>;
  loadRates: ReturnType<typeof vi.fn>;
} {
  return {
    loadMeters: vi.fn().mockResolvedValue({
      items: meters as UtilityMeter[],
      nextCursor: null,
    }),
    loadRates: vi.fn().mockResolvedValue({ items: RATES, nextCursor: null }),
  };
}

function servicesApi(): RentTermsServicesApi & {
  read: ReturnType<typeof vi.fn>;
} {
  const service = (id: string, name: string, type: string | null = null) => ({
    service_id: id,
    service_code: id,
    name_en: name,
    name_km: null,
    service_type_id: type,
    version: 1,
    rate_today_usd_cents: 1000,
    next_rate: null,
    rates: [],
    approval_periods: [],
    leases_using: 0,
  });
  return {
    read: vi.fn().mockResolvedValue({
      services: [
        service("svc-parking", "Parking", "type-car"),
        {
          ...service("svc-wifi", "Wi-Fi"),
          rate_today_usd_cents: null,
          next_rate: {
            monthly_rate_usd_cents: 800,
            effective_date: "2099-11-01",
          },
        },
      ],
      service_types: [
        {
          service_type_id: "type-car",
          name_en: "Car parking",
          name_km: null,
          one_per_lease: true,
          removed: false,
          version: 1,
        },
      ],
      today: "2026-10-29",
      can_manage: true,
    }),
  };
}

interface ShowOptions {
  leases?: LeaseApi;
  reservations?: ReservationApi;
  capabilities?: ReadonlySet<string> | null;
  utilities?: UtilityPricesApi;
  services?: RentTermsServicesApi;
  invoices?: Pick<InvoiceApi, "list">;
  buildings?: Pick<BuildingApi, "list" | "moveUnit">;
  /** DL-250 step 3: the side-menu Building switch, with these buildings. */
  menuBuildings?: Building[];
}

function unitsPage(
  client: UnitApi,
  options: ShowOptions,
  propertyId = "property-1",
  active = true,
) {
  return (
    <UnitsPage
      active={active}
      buildingApi={options.buildings ?? buildingApi([ONE])}
      capabilities={options.capabilities ?? null}
      invoiceApi={options.invoices ?? invoiceApi([])}
      language="en"
      leaseApi={options.leases ?? leaseApi()}
      propertyId={propertyId}
      reservationApi={options.reservations ?? reservationApi()}
      servicesApi={options.services ?? servicesApi()}
      unitApi={client}
      utilityApi={options.utilities ?? utilityApi()}
    />
  );
}

function show(client: UnitApi, options: ShowOptions = {}) {
  const page = unitsPage(client, options);
  const menu = options.menuBuildings;
  return render(
    menu === undefined ? (
      page
    ) : (
      <BuildingChoiceProvider
        buildingApi={{
          list: () => Promise.resolve({ items: menu, can_manage: true }),
        }}
        propertyId="property-1"
        refreshKey="units"
        unitApi={client}
      >
        <BuildingSwitch language="en" />
        {page}
      </BuildingChoiceProvider>
    ),
  );
}

function place(id: string, name: string, units = 0): Building {
  return {
    building_id: id,
    property_id: "property-1",
    name_en: name,
    name_km: null,
    address_text: null,
    description: null,
    takes_short_stays: id === "building-1",
    sort_order: id === "building-1" ? 0 : 1,
    removed: false,
    unit_count: units,
    version: 1,
  };
}

const ONE = place("building-1", "CHETANA Residence", 3);
const TWO = place("building-2", "Building Two");

function buildingApi(
  items: Building[],
  moveUnit = vi.fn(
    (moved: { unit_id: string; version: number }, buildingId: string) =>
      Promise.resolve({
        unit_id: moved.unit_id,
        building_id: buildingId,
        version: moved.version + 1,
      }),
  ),
) {
  return {
    list: vi.fn(() => Promise.resolve({ items, can_manage: true })),
    moveUnit,
  };
}

function invoice(
  id: string,
  status: InvoiceResource["status"],
  due: string,
  balance: number,
): InvoiceResource {
  return {
    id,
    property_id: "property-1",
    customer_id: "customer-1",
    lease_id: "lease-1",
    invoice_number: id.toUpperCase(),
    category: "RENT",
    status,
    invoice_date: "2026-11-01",
    due_date: due,
    billing_period: null,
    version: 1,
    original_total: { currency: "USD", minor_units: 50000 },
    adjusted_total: { currency: "USD", minor_units: 50000 },
    active_application_total: { currency: "USD", minor_units: 50000 - balance },
    outstanding_balance: { currency: "USD", minor_units: balance },
    lines: [],
    adjustments: [],
    void_event: null,
    evidence: {} as InvoiceResource["evidence"],
  };
}

function invoiceApi(items: InvoiceResource[]): Pick<InvoiceApi, "list"> {
  return {
    list: vi.fn((_property: string, filters?: { status?: string }) =>
      Promise.resolve({
        items: items.filter((item) => item.status === filters?.status),
        next_cursor: null,
        capabilities: [],
      }),
    ),
  };
}

function rowOf(number: string): HTMLElement {
  const row = screen.getByRole("link", { name: number }).closest("tr");
  if (row === null) throw new Error(`no row for ${number}`);
  return row;
}

describe("Units list", () => {
  it("TEST-FE-027 shows the Units table with status chips, Until from the Lease or Reservation, and New Unit for a manager", async () => {
    show(unitApi());

    expect(
      await screen.findByText("4 Units at CHETANA Residence"),
    ).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Unit", "Floor", "Unit Type", "Status", "Until"]);
    // The owner removed Customer and Monthly Rent (28/10/2026).
    const occupied = rowOf("U101");
    expect(occupied).toHaveTextContent("Floor 1");
    expect(occupied).toHaveTextContent("Occupied");
    expect(occupied).toHaveTextContent("31/12/2099");
    expect(occupied).not.toHaveTextContent("Sok Dara");
    expect(occupied).not.toHaveTextContent("$450.00");
    const reserved = rowOf("U102");
    expect(reserved).toHaveTextContent("1 bedroom");
    expect(reserved).toHaveTextContent("03/11/2026Reserved until");
    expect(reserved).not.toHaveTextContent("Lim Srey");
    expect(rowOf("U202")).toHaveTextContent("Under maintenance");
    expect(rowOf("U201")).toHaveTextContent("Vacant");
    expect(screen.getByText("4 Units")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "New Unit" }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1024 Until shows the End Date of a signed Lease that starts later, and of the running Lease when a renewal is signed", async () => {
    const list = vi.fn().mockResolvedValue({
      items: [
        // U101: the running Lease and its signed renewal. The renewal starts long after today:
        // from its start it is the running Lease, and Until shows its own End Date.
        lease({ start_date: "2025-01-01", end_date: "2098-12-31" }),
        lease({
          lease_id: "lease-renewal",
          start_date: "2099-01-01",
          end_date: "2099-12-31",
        }),
        // U201: signed, the Unit is Occupied, the Lease starts later.
        lease({
          lease_id: "lease-later",
          unit_id: "unit-U201",
          unit_number: "U201",
          start_date: "2099-11-01",
          end_date: "2100-10-31",
        }),
      ],
      next_cursor: null,
      can_create: true,
    });
    show(unitApi(), { leases: { list } as unknown as LeaseApi });
    await screen.findByText("4 Units at CHETANA Residence");

    expect(rowOf("U101")).toHaveTextContent("31/12/2098");
    expect(rowOf("U201")).toHaveTextContent("31/10/2100");
    // Every signed Lease is read, not only the ones running today.
    expect(list).toHaveBeenCalledWith("property-1", { status: "SIGNED" });
  });

  it("TEST-FE-028 hides New Unit, Change status and Update Unit without the server's permission", async () => {
    const client = unitApi({
      list: vi.fn().mockResolvedValue({
        items: units.map((entry) => ({ ...entry, can_manage: false })),
        next_cursor: null,
        can_manage: false,
      }),
      get: vi.fn().mockResolvedValue({ ...u201, can_manage: false }),
    });
    show(client);
    await screen.findByText("4 Units at CHETANA Residence");
    expect(
      screen.queryByRole("button", { name: "New Unit" }),
    ).not.toBeInTheDocument();

    window.location.hash = "#/units/unit-U201";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(
      await screen.findByRole("heading", { name: "U201" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Change status" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Update Unit" }),
    ).not.toBeInTheDocument();
  });

  it("TEST-FE-823 filters by floor, Unit Type and the four count cards", async () => {
    show(unitApi());
    await screen.findByText("4 Units at CHETANA Residence");
    const card = (name: RegExp) => screen.getByRole("button", { name });

    expect(card(/^Occupied: 1/)).toBeInTheDocument();
    expect(card(/^Unavailable: 1/)).toBeInTheDocument();
    fireEvent.click(card(/Unavailable/));
    expect(card(/^Unavailable/)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/Showing: Unavailable\./)).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getAllByRole("row")).toHaveLength(5);

    fireEvent.click(screen.getByRole("button", { name: "Floor 2" }));
    expect(screen.getByText("2 Units")).toBeInTheDocument();
    expect(card(/^Occupied: 0/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All floors" }));
    fireEvent.change(screen.getByLabelText("Unit Type"), {
      target: { value: "ONE_BEDROOM" },
    });
    expect(screen.getByText("1 Unit")).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "Penthouse" }),
    ).not.toBeInTheDocument();
  });

  it("TEST-FE-825 opens a Unit by its address and shows “—” when Leases cannot be read", async () => {
    expect(pageFromHash("#/units/unit-U101")).toBe("units");
    expect(detailFromHash("#/units/unit-U101")).toBe("unit-U101");
    expect(detailFromHash("#/units")).toBeNull();
    expect(detailFromHash("#/nothing/x")).toBeNull();
    expect(detailFromHash("#/units/%E0")).toBeNull();
    expect(hashForPage("units", "a b")).toBe("#/units/a%20b");

    show(unitApi(), {
      leases: { list: vi.fn().mockRejectedValue(new Error("403")) } as never,
    });
    expect(
      await screen.findByText(/cannot read Leases or Reservations/),
    ).toBeInTheDocument();
    expect(rowOf("U101")).toHaveTextContent("—");
    fireEvent.click(screen.getByRole("link", { name: "U201" }));
    expect(window.location.hash).toBe("#/units/unit-U201");
    expect(
      await screen.findByRole("heading", { name: "U201" }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-030 names a list that could not be read and a change someone else made first", async () => {
    const list = vi
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue({ items: units, next_cursor: null, can_manage: true });
    const update = vi.fn().mockRejectedValue(new UnitConflictError());
    const client = unitApi({ list, update });
    show(client);
    expect(
      await screen.findByText(
        "The Units could not be loaded. Retry when the service is available.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("4 Units at CHETANA Residence");

    window.location.hash = "#/units/unit-U201";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    fireEvent.click(await screen.findByRole("button", { name: "Update Unit" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }),
    );
    expect(
      await screen.findByText(/Someone else changed this Unit first\./),
    ).toBeInTheDocument();
    // The dialog closes, so the next save starts from the latest details.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(client.get).toHaveBeenCalledTimes(2);
    });
  });

  it('TEST-FE-1949 (owner 12/11/2026: "check all card is link to correct place") "#/units?show=vacant" opens the list on the Vacant card, on every floor and type; a card chosen by hand is kept in the address and Show all gives the plain address again', async () => {
    window.location.hash = "#/units?show=vacant";
    show(unitApi());
    expect(await screen.findByText(/Showing: Vacant\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Vacant: 1/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Only U201 is Vacant.
    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(rowOf("U201")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Unavailable: 1/ }));
    expect(window.location.hash).toBe("#/units?show=na");
    expect(rowOf("U202")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(window.location.hash).toBe("#/units");
    expect(screen.getAllByRole("row")).toHaveLength(5);

    // The card's address opened again while a floor is chosen: every floor shows again.
    fireEvent.click(screen.getByRole("button", { name: "Floor 1" }));
    expect(screen.getByText("2 Units")).toBeInTheDocument();
    window.location.hash = "#/units?show=vacant";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(await screen.findByText(/Showing: Vacant\./)).toBeInTheDocument();
    expect(rowOf("U201")).toBeInTheDocument();
  });
});

describe("Unit page", () => {
  it("TEST-FE-029 keeps the Unit details, Lease, Meters, Invoices and History apart and lists the History", async () => {
    window.location.hash = "#/units/unit-U101";
    const client = unitApi({
      timeline: vi.fn().mockResolvedValue({
        items: [
          {
            event_id: "event-2",
            occurred_at: "2026-10-24T05:30:00Z",
            actor_id: "actor-1",
            action: "unit.status_changed",
            entity_type: "unit",
            reason: "Aircon repaired",
            previous_state: { status: "UNDER_MAINTENANCE" },
            resulting_state: { status: "VACANT" },
            correlation_id: "event-2",
            outcome: "SUCCEEDED",
          },
          {
            event_id: "event-1",
            occurred_at: "2025-08-24T00:00:00Z",
            actor_id: "actor-1",
            action: "unit.created",
            entity_type: "unit",
            reason: "Created",
            previous_state: null,
            resulting_state: { status: "VACANT" },
            correlation_id: "event-1",
            outcome: "SUCCEEDED",
          },
        ],
        next_cursor: null,
      }),
    });
    show(client);

    expect(
      await screen.findByRole("heading", { name: "U101" }),
    ).toBeInTheDocument();
    // Owner 14/11/2026: no line under the title; the Unit details card has these facts.
    expect(
      screen.queryByText("Floor 1 · Studio · 36 m² · CHETANA Residence"),
    ).toBeNull();
    for (const name of [
      "Unit details",
      "Current Lease",
      "Lease history",
      "Electricity and water",
      "Invoices for this Unit",
      "History",
    ]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    const details = screen
      .getByRole("heading", { name: "Unit details" })
      .closest("section");
    if (details === null) throw new Error("no details card");
    expect(details).toHaveTextContent("ViewRiver view");
    // V1.1 (DL-115 (I)): the features list replaces Bedrooms, Bathrooms, Kitchen and Balcony.
    expect(details).toHaveTextContent("Bedroom ×1");
    expect(details).not.toHaveTextContent("Bathrooms");
    expect(details).not.toHaveTextContent("Kitchen");
    const leaseCard = screen
      .getByRole("heading", { name: "Current Lease" })
      .closest("section");
    if (leaseCard === null) throw new Error("no Lease card");
    expect(leaseCard).toHaveTextContent("Primary TenantSok Dara");
    expect(leaseCard).toHaveTextContent("SignersSok Dara, Chan Vanna");
    expect(leaseCard).toHaveTextContent("Period01/01/2026 – 31/12/2099");
    const history = screen
      .getByRole("heading", { name: "History" })
      .closest("section");
    if (history === null) throw new Error("no History card");
    const lines = within(history).getAllByRole("listitem");
    expect(lines[0]).toHaveTextContent(
      "Status changed to Vacant: Aircon repaired24/10/2026 12:30",
    );
    expect(history).toHaveTextContent("Lease signed by Sok Dara.");
    expect(history).toHaveTextContent("Sok Dara moved in.");
    expect(history).toHaveTextContent("Unit created.");
    for (const link of screen.getAllByRole("link", { name: "Open Lease" })) {
      expect(link).toHaveAttribute("href", "#/leases/lease-1");
    }
  });

  it("TEST-FE-2210 (Property fix 5, owner 14/11/2026) the Unit page lists the running Lease's unpaid and part-paid Invoices by due date, each opening its Invoice, with no builder notes", async () => {
    window.location.hash = "#/units/unit-U101";
    const invoices = invoiceApi([
      invoice("inv-2", "PARTIALLY_PAID", "2026-11-05", 12000),
      invoice("inv-1", "UNPAID", "2026-10-05", 50000),
      invoice("inv-3", "PAID", "2026-09-05", 0),
    ]);
    show(unitApi(), { invoices });

    const card = (
      await screen.findByRole("heading", { name: "Invoices for this Unit" })
    ).closest("section");
    if (card === null) throw new Error("no Invoices card");
    await waitFor(() => {
      expect(within(card).getAllByRole("listitem")).toHaveLength(2);
    });
    const lines = within(card).getAllByRole("listitem");
    expect(lines[0]).toHaveTextContent("INV-1due 05/10/2026$500.00");
    expect(lines[1]).toHaveTextContent("INV-2due 05/11/2026$120.00");
    expect(within(card).getByRole("link", { name: "INV-1" })).toHaveAttribute(
      "href",
      hashForPage("invoices", "inv-1"),
    );
    expect(invoices.list).toHaveBeenCalledWith("property-1", {
      lease_id: "lease-1",
      status: "UNPAID",
    });
    expect(screen.queryByText(/V1\.2|step R5|file storage/)).toBeNull();
    expect(screen.getByText("No photo yet")).toBeInTheDocument();
  });

  it("TEST-FE-1105 the Unit page shows each Meter with the price in force and the next one, and a kind with no Meter is not billed (V1-061)", async () => {
    window.location.hash = "#/units/unit-U101";
    const utilities = utilityApi([
      {
        id: "meter-1",
        unit_id: "unit-U101",
        utility_type: "ELECTRICITY",
        serial_number: "EL-101",
        current: true,
        deactivated_date: null,
        failure_date: null,
      },
    ]);
    show(unitApi(), { utilities });

    const card = (
      await screen.findByRole("heading", { name: "Electricity and water" })
    ).closest("section");
    if (card === null) throw new Error("no Utilities card");
    await waitFor(() => {
      expect(card).toHaveTextContent("Meter EL-101");
    });
    expect(card).toHaveTextContent("$0.25 per kWh since 24/01/2025");
    expect(card).toHaveTextContent("From 24/01/2099: $0.30 per kWh");
    expect(card).toHaveTextContent("Working");
    expect(card).toHaveTextContent(
      "WaterNo meter, so this Unit is not billed for it.",
    );
    expect(card).not.toHaveTextContent("$0.75");
    expect(utilities.loadMeters).toHaveBeenCalledWith("unit-U101", undefined);
    expect(utilities.loadRates).toHaveBeenCalledWith("property-1", undefined);
  });

  it("TEST-FE-1107 the Unit page shows the default Rent and each required Service by its type and monthly rate, and a Manager changes them in whole cents (V1-061, DL-110)", async () => {
    window.location.hash = "#/units/unit-U103";
    const terms = unit("U103", {
      default_monthly_rent_usd_cents: 45_000,
      required_service_ids: ["svc-parking"],
    });
    const setRentTerms = vi.fn().mockResolvedValue({
      ...terms,
      version: 3,
      default_monthly_rent_usd_cents: 47_550,
      required_service_ids: ["svc-parking", "svc-wifi"],
    });
    const client = unitApi({
      get: vi.fn().mockImplementation(() =>
        Promise.resolve(
          setRentTerms.mock.calls.length === 0
            ? terms
            : {
                ...terms,
                version: 3,
                default_monthly_rent_usd_cents: 47_550,
                required_service_ids: ["svc-parking", "svc-wifi"],
              },
        ),
      ),
      setRentTerms,
    });
    show(client);

    expect(await screen.findByTestId("unit-default-rent")).toHaveTextContent(
      "$450.00",
    );
    await waitFor(() => {
      // The card shows each Service's type and today's monthly rate (owner 29/10/2026).
      expect(screen.getByTestId("unit-required-services")).toHaveTextContent(
        /^Car parking \$10\.00 per month$/,
      );
    });
    const card = screen
      .getByRole("heading", { name: "Rent and Services" })
      .closest("section");
    if (card === null) throw new Error("no Rent and Services card");
    fireEvent.click(within(card).getByRole("button", { name: "Change" }));
    const dialog = await screen.findByRole("dialog");
    const rent = within(dialog).getByLabelText("Default Rent per month");
    fireEvent.change(rent, { target: { value: "475.5x" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText(
        "Enter the Rent in dollars and cents above 0, or leave it empty.",
      ),
    ).toBeInTheDocument();
    expect(setRentTerms).not.toHaveBeenCalled();
    fireEvent.change(rent, { target: { value: "475.5" } });
    fireEvent.click(within(dialog).getByLabelText("Wi-Fi"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(setRentTerms).toHaveBeenCalledWith(terms, {
        default_monthly_rent_usd_cents: 47_550,
        required_service_ids: ["svc-parking", "svc-wifi"],
      });
    });
    expect(
      await screen.findByText("The Rent and Services of U103 are saved."),
    ).toBeInTheDocument();
    // A rate that starts later says from when.
    await waitFor(() => {
      expect(screen.getByTestId("unit-required-services")).toHaveTextContent(
        "Car parking $10.00 per month, Wi-Fi $8.00 per month from 01/11/2099",
      );
    });
  });

  it("TEST-FE-2336 Use the Unit Type price locks the Rent box and saves the type price; the card says the Rent is the type price (DL-253)", async () => {
    window.location.hash = "#/units/unit-U103";
    const terms = unit("U103", { default_monthly_rent_usd_cents: 45_000 });
    const saved = {
      ...terms,
      version: 3,
      default_monthly_rent_usd_cents: 40_000,
      rent_from_type: true,
    };
    const setRentTerms = vi.fn().mockResolvedValue(saved);
    const client = unitApi({
      get: vi
        .fn()
        .mockImplementation(() =>
          Promise.resolve(setRentTerms.mock.calls.length === 0 ? terms : saved),
        ),
      setRentTerms,
    });
    show(client);

    expect(await screen.findByTestId("unit-default-rent")).toHaveTextContent(
      /^\$450\.00$/,
    );
    const card = screen
      .getByRole("heading", { name: "Rent and Services" })
      .closest("section");
    if (card === null) throw new Error("no Rent and Services card");
    fireEvent.click(within(card).getByRole("button", { name: "Change" }));
    const dialog = await screen.findByRole("dialog");
    const rent = within(dialog).getByLabelText("Default Rent per month");
    expect(rent).toBeEnabled();
    fireEvent.click(within(dialog).getByLabelText("Use the Unit Type price"));
    expect(rent).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(setRentTerms).toHaveBeenCalledWith(terms, {
        default_monthly_rent_usd_cents: 45_000,
        required_service_ids: [],
        uses_type_price: true,
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId("unit-default-rent")).toHaveTextContent(
        "$400.00 (Unit Type price)",
      );
    });
  });

  it("TEST-FE-1108 a person who may not manage the Unit sees the Rent and Services but cannot change them, and a Unit with none says so (V1-061, DL-110)", async () => {
    window.location.hash = "#/units/unit-U103";
    show(
      unitApi({
        get: vi.fn().mockResolvedValue(unit("U103", { can_manage: false })),
      }),
    );
    expect(await screen.findByTestId("unit-default-rent")).toHaveTextContent(
      "Not set",
    );
    expect(screen.getByTestId("unit-required-services")).toHaveTextContent(
      "None",
    );
    const card = screen
      .getByRole("heading", { name: "Rent and Services" })
      .closest("section");
    if (card === null) throw new Error("no Rent and Services card");
    expect(within(card).queryByRole("button", { name: "Change" })).toBeNull();
  });

  it("TEST-FE-1106 the Units list shows today's Utility prices, and nothing is read without the right to read Utilities (V1-061)", async () => {
    const utilities = utilityApi();
    const view = show(unitApi(), { utilities });
    expect(await screen.findByTestId("utility-prices")).toHaveTextContent(
      "Utility prices now: Electricity $0.25 per kWh · Water $0.75 per m³",
    );
    view.unmount();

    const hidden = utilityApi();
    show(unitApi(), {
      utilities: hidden,
      capabilities: new Set(["units.read"]),
    });
    expect(
      await screen.findByRole("link", { name: "U101" }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("utility-prices")).toBeNull();
    expect(hidden.loadRates).not.toHaveBeenCalled();
  });

  it("TEST-FE-1074 each button opens its own place: New Lease opens the form with the Unit chosen or the draft from its Reservation, and Open Lease, Open draft Lease and Open Reservation open that record", async () => {
    const all = [
      lease(),
      lease({
        lease_id: "lease-draft",
        unit_id: "unit-U202",
        unit_number: "U202",
        status: "DRAFTED",
        signed_at: null,
      }),
    ];
    const leases = {
      list: vi.fn((_: string, filters: { unit_id?: string } = {}) =>
        Promise.resolve({
          items:
            filters.unit_id === undefined
              ? all
              : all.filter((entry) => entry.unit_id === filters.unit_id),
          next_cursor: null,
          can_create: true,
        }),
      ),
    } as unknown as LeaseApi;
    const client = unitApi();
    const hrefs = (name: string) =>
      screen
        .getAllByRole("link", { name })
        .map((link) => link.getAttribute("href"));
    const open = async (number: string) => {
      window.location.hash = `#/units/unit-${number}`;
      const view = show(client, { leases });
      expect(
        await screen.findByRole("heading", { name: number }),
      ).toBeInTheDocument();
      return view;
    };

    let view = await open("U201");
    expect(hrefs("New Lease")).toEqual(["#/leases/unit%3Aunit-U201"]);
    expect(hrefs("New Reservation")).toEqual([
      "#/reservations/new%3Aunit-U201",
    ]);
    view.unmount();

    view = await open("U102");
    expect(hrefs("New Lease from Reservation")).toEqual([
      "#/leases/new%3Areservation-1",
    ]);
    // The head and the Reservation card.
    expect(hrefs("Open Reservation")).toEqual([
      "#/reservations/reservation-1",
      "#/reservations/reservation-1",
    ]);
    view.unmount();

    view = await open("U202");
    expect(hrefs("Open draft Lease")).toEqual(["#/leases/lease-draft"]);
    expect(hrefs("New Lease")).toEqual(["#/leases/unit%3Aunit-U202"]);
    view.unmount();

    await open("U101");
    // Property fix 4 (owner 14/11/2026): Open Lease is in the Current Lease card only.
    expect(hrefs("Open Lease")).toEqual(["#/leases/lease-1"]);
    expect(screen.queryByRole("link", { name: "New Lease" })).toBeNull();
  });

  it("TEST-FE-824 changes the status only with a reason and not while a Lease holds the Unit", async () => {
    window.location.hash = "#/units/unit-U101";
    const update = vi
      .fn()
      .mockResolvedValue(
        unit("U202", { status: "VACANT", floor: "2", version: 3 }),
      );
    const client = unitApi({ update });
    const { unmount } = show(client);
    fireEvent.click(
      await screen.findByRole("button", { name: "Change status" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "This Unit has a signed Lease. Its status changes only through a move-out.",
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    unmount();

    window.location.hash = "#/units/unit-U202";
    show(client);
    fireEvent.click(
      await screen.findByRole("button", { name: "Change status" }),
    );
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog)
        .getAllByRole("radio")
        .map((radio) => radio.closest("label")?.textContent),
    ).toEqual(["Vacant", "Cleaning", "Under maintenance", "Out of service"]);
    fireEvent.click(within(dialog).getByRole("radio", { name: "Vacant" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("Give the reason for the change."),
    ).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: " Aircon repaired " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("U202 is now Vacant.")).toBeInTheDocument();
    expect(update).toHaveBeenCalledWith(u202, {
      status: "VACANT",
      reason: "Aircon repaired",
    });
  });

  it("TEST-FE-2280 C2: a Unit with a Lease that starts later shows Vacant with the start date and offers no Reservation; Change status starts at the condition staff set (DL-241)", async () => {
    const later = unit("U401", {
      status: "VACANT",
      condition: "VACANT",
      lease_starts_on: "2026-12-01",
    });
    const guestIn = unit("U402", {
      status: "SHORT_STAY",
      condition: "VACANT",
    });
    const client = unitApi({
      list: vi.fn().mockResolvedValue({
        items: [later, guestIn],
        next_cursor: null,
        can_manage: true,
      }),
      get: vi.fn((unitId: string) =>
        Promise.resolve(unitId === "unit-U401" ? later : guestIn),
      ),
    });
    const { unmount } = show(client);
    const row = (await screen.findByRole("link", { name: "U401" })).closest(
      "tr",
    );
    if (row === null) throw new Error("no row");
    expect(row).toHaveTextContent("Vacant");
    expect(row).toHaveTextContent("Lease from 01/12/2026");
    unmount();

    window.location.hash = "#/units/unit-U401";
    const page = show(client);
    expect(
      await screen.findByText(
        "A signed Lease starts on 01/12/2026. Until then the Unit is empty, but it cannot be reserved or leased to someone else.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Make Reservation" }),
    ).toBeNull();
    page.unmount();

    window.location.hash = "#/units/unit-U402";
    show(client);
    fireEvent.click(
      await screen.findByRole("button", { name: "Change status" }),
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("radio", { name: "Vacant" })).toBeChecked();
  });

  it("TEST-FE-1121 New Unit takes the default Rent and the required Services and saves them right after the Unit; a wrong amount is refused first (V1-061, DL-110)", async () => {
    const setRentTerms = vi
      .fn()
      .mockResolvedValue(unit("U107", { version: 2 }));
    const client = unitApi({ setRentTerms });
    show(client);
    fireEvent.click(await screen.findByRole("button", { name: "New Unit" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Unit number/), {
      target: { value: "U107" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Floor/), {
      target: { value: "FLOOR-F002" },
    });
    const rent = within(dialog).getByLabelText("Default Rent per month");
    fireEvent.change(rent, { target: { value: "350.555" } });
    fireEvent.click(await within(dialog).findByLabelText("Parking"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(rent).toHaveAttribute("aria-invalid", "true");
    expect(client.create).not.toHaveBeenCalled();

    fireEvent.change(rent, { target: { value: "350" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(window.location.hash).toBe("#/units/unit-U107");
    });
    expect(client.create).toHaveBeenCalledTimes(1);
    expect(setRentTerms).toHaveBeenCalledWith(
      expect.objectContaining({ unit_id: "unit-U107" }),
      {
        default_monthly_rent_usd_cents: 35_000,
        required_service_ids: ["svc-parking"],
      },
    );
  });

  it("TEST-FE-1122 when the Unit is saved but its Rent and Services are not, New Unit says so and only closes (V1-061)", async () => {
    const setRentTerms = vi.fn().mockRejectedValue(new UnitInvalidError());
    const client = unitApi({ setRentTerms });
    show(client);
    fireEvent.click(await screen.findByRole("button", { name: "New Unit" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Unit number/), {
      target: { value: "U107" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Floor/), {
      target: { value: "FLOOR-F002" },
    });
    fireEvent.change(within(dialog).getByLabelText("Default Rent per month"), {
      target: { value: "350" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Saved: Unit U107. Not saved: Rent and Services. Check the page of the Unit, and set there what is missing.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "OK" }));
    await waitFor(() => {
      expect(window.location.hash).toBe("#/units/unit-U107");
    });
    expect(client.create).toHaveBeenCalledTimes(1);
  });

  it("TEST-FE-1125 Edit features changes how many of each, removes one with × and adds one from Settings, then saves the whole list (V1.1, DL-115 (I))", async () => {
    window.location.hash = "#/units/unit-U103";
    const before = unit("U103", {
      features: [{ item_id: "UNIT_FEATURE-BEDROOM", count: 2 }],
    });
    const saved = {
      ...before,
      version: 3,
      features: [{ item_id: "UNIT_FEATURE-MAIN_ROOM", count: 1 }],
    };
    const setFeatures = vi.fn().mockResolvedValue(saved);
    const client = unitApi({
      get: vi
        .fn()
        .mockImplementation(() =>
          Promise.resolve(setFeatures.mock.calls.length === 0 ? before : saved),
        ),
      setFeatures,
    });
    show(client);
    const details = (
      await screen.findByRole("heading", { name: "Unit details" })
    ).closest("section");
    if (details === null) throw new Error("no details card");
    await waitFor(() => {
      expect(details).toHaveTextContent("Bedroom ×2");
    });
    fireEvent.click(
      within(details).getByRole("button", { name: "Edit features" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Bedroom");
    expect(dialog).not.toHaveTextContent("BedroomRoom");
    const count = within(dialog).getByLabelText("How many Bedroom");
    fireEvent.click(within(dialog).getByLabelText("One more Bedroom"));
    expect(count).toHaveTextContent("3");
    fireEvent.click(within(dialog).getByLabelText("One fewer Bedroom"));
    fireEvent.click(within(dialog).getByLabelText("One fewer Bedroom"));
    expect(count).toHaveTextContent("1");
    // A count stays from 1 to 9.
    expect(within(dialog).getByLabelText("One fewer Bedroom")).toBeDisabled();
    fireEvent.click(within(dialog).getByLabelText("Remove Bedroom"));
    expect(within(dialog).queryByLabelText("How many Bedroom")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Add a feature"), {
      target: { value: "UNIT_FEATURE-MAIN_ROOM" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(
      within(dialog).getByLabelText("How many Main room"),
    ).toHaveTextContent("1");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save features" }),
    );
    await waitFor(() => {
      expect(setFeatures).toHaveBeenCalledWith(before, [
        { item_id: "UNIT_FEATURE-MAIN_ROOM", count: 1 },
      ]);
    });
    expect(
      await screen.findByText("The features of Unit U103 are saved."),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(details).toHaveTextContent("Main room ×1");
    });
  });

  it("TEST-FE-1126 Edit features: someone else's change closes the form and reads the Unit again; a refused list stays open with the reason (V1.1)", async () => {
    window.location.hash = "#/units/unit-U103";
    const before = unit("U103");
    const setFeatures = vi
      .fn()
      .mockRejectedValueOnce(new UnitInvalidError())
      .mockRejectedValueOnce(new UnitConflictError());
    const get = vi.fn().mockResolvedValue(before);
    show(unitApi({ get, setFeatures }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit features" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save features" }),
    );
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save features" }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(get.mock.calls.length).toBeGreaterThan(1);
  });

  it("TEST-FE-1123 the Unit page offers Add electricity meter and Add water meter for a kind with no meter, set to this Unit (V1-061)", async () => {
    window.location.hash = "#/units/unit-U101";
    const installMeter = vi.fn().mockResolvedValue({
      id: "meter-2",
      unit_id: "unit-U101",
      utility_type: "WATER",
      serial_number: "WA-U101",
      current: true,
      deactivated_date: null,
      failure_date: null,
    });
    const utilities = {
      ...utilityApi([
        {
          id: "meter-1",
          unit_id: "unit-U101",
          utility_type: "ELECTRICITY",
          serial_number: "EL-101",
          current: true,
          deactivated_date: null,
          failure_date: null,
        },
      ]),
      installMeter,
    };
    show(unitApi(), { utilities });
    const card = (
      await screen.findByRole("heading", { name: "Electricity and water" })
    ).closest("section");
    if (card === null) throw new Error("no Utilities card");
    const add = await within(card).findByRole("button", {
      name: "Add water meter",
    });
    expect(
      within(card).queryByRole("button", { name: "Add electricity meter" }),
    ).toBeNull();
    fireEvent.click(add);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText("Water")).toBeChecked();
    expect(within(dialog).getByLabelText(/^Unit/)).toHaveValue("unit-U101");
    fireEvent.change(within(dialog).getByLabelText(/^Serial/), {
      target: { value: "WA-U101" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add meter" }));
    await waitFor(() => {
      expect(installMeter).toHaveBeenCalledTimes(1);
    });
    expect(installMeter.mock.calls[0]?.[0]).toBe("unit-U101");
    expect(installMeter.mock.calls[0]?.[1]).toMatchObject({
      utility_type: "WATER",
      serial_number: "WA-U101",
    });
    expect(
      await within(card).findByText("WA-U101 added to U101."),
    ).toBeInTheDocument();

    cleanup();
    show(unitApi(), {
      capabilities: new Set(["utility.read"]),
      utilities,
    });
    const quiet = (
      await screen.findByRole("heading", { name: "Electricity and water" })
    ).closest("section");
    if (quiet === null) throw new Error("no Utilities card");
    await within(quiet).findByText(/Meter EL-101/);
    expect(within(quiet).queryByRole("button")).toBeNull();
  });

  it("TEST-FE-818 adds a Unit with the Floor and Unit Type from the Settings lists, and Update Unit never sends the Unit number", async () => {
    const client = unitApi();
    show(client);
    fireEvent.click(await screen.findByRole("button", { name: "New Unit" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("Enter the Unit number."),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Choose the floor.")).toBeInTheDocument();
    expect(client.create).not.toHaveBeenCalled();
    const floors = within(dialog).getByLabelText(/^Floor/);
    expect(
      within(floors)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Choose a floor", "1", "2"]);
    expect(
      within(within(dialog).getByLabelText("Unit Type"))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Studio", "1 bedroom"]);

    fireEvent.change(within(dialog).getByLabelText(/^Unit number/), {
      target: { value: " u107 " },
    });
    fireEvent.change(floors, { target: { value: "FLOOR-F002" } });
    fireEvent.change(within(dialog).getByLabelText("Unit Type"), {
      target: { value: "ONE_BEDROOM" },
    });
    fireEvent.change(within(dialog).getByLabelText("Size (m²)"), {
      target: { value: "36" },
    });
    fireEvent.change(within(dialog).getByLabelText("View"), {
      target: { value: "VIEW-RIVER" },
    });
    // V1.1 (DL-115 (I)): New Unit no longer asks Bedrooms, Bathrooms, Kitchen or Room features.
    for (const gone of [/^Bedrooms/, /^Bathrooms/, /^Kitchen/, "Balcony"]) {
      expect(within(dialog).queryByLabelText(gone)).toBeNull();
    }
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(window.location.hash).toBe("#/units/unit-U107");
    });
    expect(client.create).toHaveBeenCalledWith("property-1", {
      unit_number: "U107",
      floor_item_id: "FLOOR-F002",
      unit_type: "ONE_BEDROOM",
      status: "VACANT",
      size_square_metres: "36.00",
      view_item_id: "VIEW-RIVER",
      notes: null,
    });

    cleanup();
    window.location.hash = "#/units/unit-U201";
    show(client);
    fireEvent.click(await screen.findByRole("button", { name: "Update Unit" }));
    const edit = screen.getByRole("dialog");
    expect(edit).toHaveTextContent("Update Unit · U201");
    expect(within(edit).queryByLabelText(/^Unit number/)).toBeNull();
    fireEvent.change(within(edit).getByLabelText("Notes"), {
      target: { value: "Corner Unit" },
    });
    fireEvent.click(within(edit).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Unit U201 updated.")).toBeInTheDocument();
    const [, sent] = vi.mocked(client.update).mock.calls[0] ?? [];
    expect(sent).toMatchObject({
      floor_item_id: "FLOOR-F002",
      unit_type: "STUDIO",
      notes: "Corner Unit",
    });
    // The old details are left as they were.
    for (const kept of [
      "unit_number",
      "bedrooms",
      "bathrooms",
      "kitchen_item_id",
      "room_feature_ids",
    ]) {
      expect(sent).not.toHaveProperty(kept);
    }
  });
});

describe("For rent (V1.1 rework part 1)", () => {
  const w01 = unit("W01", {
    for_rent: false,
    features: [
      { item_id: "UNIT_FEATURE-BEDROOM", count: 2 },
      { item_id: "UNIT_FEATURE-MAIN_ROOM", count: 1 },
    ],
  });

  it("TEST-FE-1131 a Unit not for rent leaves the Units table and its counts and shows in the Units not for rent card", async () => {
    show(
      unitApi({
        list: vi.fn().mockResolvedValue({
          items: [...units, w01],
          next_cursor: null,
          can_manage: true,
        }),
      }),
    );
    const card = (
      await screen.findByRole("heading", { name: "Units not for rent" })
    ).closest("section");
    if (card === null) throw new Error("no card");
    expect(within(card).getByRole("link", { name: "W01" })).toHaveAttribute(
      "href",
      "#/units/unit-W01",
    );
    expect(card).toHaveTextContent("Not for rent");
    expect(card).toHaveTextContent("3 places");
    const table = screen.getAllByRole("table")[0];
    if (table === undefined) throw new Error("no table");
    expect(within(table).queryByRole("link", { name: "W01" })).toBeNull();
    expect(screen.getByText("4 Units")).toBeInTheDocument();
  });

  it("TEST-FE-1132 the Unit page shows For rent with Change; a Unit not for rent offers no Reservation or Lease; a Unit in use stays for rent", async () => {
    window.location.hash = "#/units/unit-U201";
    const before = unit("U201");
    const saved = { ...before, version: 3, for_rent: false };
    const setForRent = vi
      .fn()
      .mockRejectedValueOnce(new UnitInUseError())
      .mockResolvedValueOnce(saved);
    const get = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(setForRent.mock.calls.length < 2 ? before : saved),
      );
    show(unitApi({ get, setForRent }));
    const details = (
      await screen.findByRole("heading", { name: "Unit details" })
    ).closest("section");
    if (details === null) throw new Error("no details card");
    expect(details).toHaveTextContent("For rentYes");
    expect(
      screen.getByRole("link", { name: "New Reservation" }),
    ).toBeInTheDocument();
    fireEvent.click(within(details).getByRole("button", { name: "Change" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Change For rent · U201",
    });
    fireEvent.click(within(dialog).getByLabelText("Not for rent"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText(
        "This Unit has a Reservation or a Lease, so it stays for rent until they end.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("U201 is not for rent now."),
    ).toBeInTheDocument();
    expect(setForRent).toHaveBeenLastCalledWith(before, false);
    await waitFor(() => {
      expect(details).toHaveTextContent("For rentNot for rent");
    });
    expect(screen.queryByRole("link", { name: "New Reservation" })).toBeNull();
    expect(screen.queryByRole("link", { name: "New Lease" })).toBeNull();
    expect(details).toHaveTextContent("it is left out of every renting screen");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("TEST-FE-1133 New Unit and Update Unit ask For rent: Not for rent is saved right after the Unit, and a Unit in use refuses it before anything is saved", async () => {
    const created = unit("W01");
    const marked = { ...created, version: 3, for_rent: false };
    const setForRent = vi.fn().mockResolvedValue(marked);
    const client = unitApi({
      create: vi.fn().mockResolvedValue(created),
      setForRent,
    });
    show(client);
    fireEvent.click(await screen.findByRole("button", { name: "New Unit" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText("Yes")).toBeChecked();
    fireEvent.change(within(dialog).getByLabelText(/^Unit number/), {
      target: { value: "W01" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Floor/), {
      target: { value: "FLOOR-F001" },
    });
    fireEvent.click(within(dialog).getByLabelText("Not for rent"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(window.location.hash).toBe("#/units/unit-W01");
    });
    expect(setForRent).toHaveBeenCalledWith(created, false);

    cleanup();
    window.location.hash = "#/units/unit-U101";
    const update = vi.fn();
    const refused = vi.fn().mockRejectedValue(new UnitInUseError());
    show(unitApi({ setForRent: refused, update }));
    fireEvent.click(await screen.findByRole("button", { name: "Update Unit" }));
    const edit = screen.getByRole("dialog");
    fireEvent.click(within(edit).getByLabelText("Not for rent"));
    fireEvent.click(within(edit).getByRole("button", { name: "Save" }));
    expect(
      await within(edit).findByText(
        "This Unit has a Reservation or a Lease, so it stays for rent until they end.",
      ),
    ).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });

  it("TEST-FE-1134 an Occupied Unit keeps For rent locked: no Change on the Unit page and the choice is disabled in Update Unit", async () => {
    window.location.hash = "#/units/unit-U301";
    const occupied = unit("U301", { status: "OCCUPIED" });
    const setForRent = vi.fn();
    show(unitApi({ get: vi.fn().mockResolvedValue(occupied), setForRent }));
    const details = (
      await screen.findByRole("heading", { name: "Unit details" })
    ).closest("section");
    if (details === null) throw new Error("no details card");
    expect(details).toHaveTextContent("For rentYes");
    expect(
      within(details).queryByRole("button", { name: "Change" }),
    ).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Update Unit" }));
    const edit = screen.getByRole("dialog");
    expect(within(edit).getByLabelText("Yes")).toBeChecked();
    expect(within(edit).getByLabelText("Yes")).toBeDisabled();
    expect(within(edit).getByLabelText("Not for rent")).toBeDisabled();
    expect(edit).toHaveTextContent(
      "This Unit is Reserved or Occupied, so it stays for rent.",
    );
    fireEvent.click(within(edit).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(setForRent).not.toHaveBeenCalled();
  });

  it("TEST-FE-2311 New Unit shows a Building box only with two or more buildings; a building other than the first is set right after the Unit is saved, before Not for rent (DL-250)", async () => {
    const created = { ...unit("W01"), building_id: "building-1" };
    const setForRent = vi.fn((current: UnitResource, forRent: boolean) =>
      Promise.resolve({ ...current, for_rent: forRent, version: 9 }),
    );
    const buildings = buildingApi([ONE, TWO]);
    show(unitApi({ create: vi.fn().mockResolvedValue(created), setForRent }), {
      buildings,
    });
    fireEvent.click(await screen.findByRole("button", { name: "New Unit" }));
    const dialog = screen.getByRole("dialog");
    const box = await within(dialog).findByLabelText("Building");
    expect(
      within(box)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["CHETANA Residence", "Building Two"]);
    expect(box).toHaveValue("building-1");
    fireEvent.change(within(dialog).getByLabelText(/^Unit number/), {
      target: { value: "W01" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Floor/), {
      target: { value: "FLOOR-F001" },
    });
    fireEvent.change(box, { target: { value: "building-2" } });
    fireEvent.click(within(dialog).getByLabelText("Not for rent"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(window.location.hash).toBe("#/units/unit-W01");
    });
    expect(buildings.moveUnit).toHaveBeenCalledWith(
      created,
      "building-2",
      "Building chosen on New Unit",
    );
    // Not for rent is saved with the version the move gave back.
    expect(setForRent).toHaveBeenCalledWith(
      { ...created, building_id: "building-2", version: created.version + 1 },
      false,
    );
  });

  it("TEST-FE-2312 with one building New Unit shows no Building box and moves nothing; a Unit left in the first building is not moved; a refused move says where the Unit was saved (DL-250)", async () => {
    const created = { ...unit("W02"), building_id: "building-1" };
    const single = buildingApi([ONE]);
    show(unitApi({ create: vi.fn().mockResolvedValue(created) }), {
      buildings: single,
    });
    fireEvent.click(await screen.findByRole("button", { name: "New Unit" }));
    let dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByLabelText("Building")).toBeNull();
    cleanup();

    const two = buildingApi([ONE, TWO]);
    show(unitApi({ create: vi.fn().mockResolvedValue(created) }), {
      buildings: two,
    });
    fireEvent.click(await screen.findByRole("button", { name: "New Unit" }));
    dialog = screen.getByRole("dialog");
    await within(dialog).findByLabelText("Building");
    fireEvent.change(within(dialog).getByLabelText(/^Unit number/), {
      target: { value: "W02" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Floor/), {
      target: { value: "FLOOR-F001" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(window.location.hash).toBe("#/units/unit-W02");
    });
    expect(two.moveUnit).not.toHaveBeenCalled();
    cleanup();
    window.location.hash = "#/units";

    const refused = buildingApi(
      [ONE, TWO],
      vi.fn(() => Promise.reject(new BuildingRefusedError())),
    );
    show(unitApi({ create: vi.fn().mockResolvedValue(created) }), {
      buildings: refused,
    });
    fireEvent.click(await screen.findByRole("button", { name: "New Unit" }));
    dialog = screen.getByRole("dialog");
    fireEvent.change(await within(dialog).findByLabelText("Building"), {
      target: { value: "building-2" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Unit number/), {
      target: { value: "W02" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Floor/), {
      target: { value: "FLOOR-F001" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Saved: Unit W02. Not saved: the building you chose (the Unit is in CHETANA Residence). Check the page of the Unit, and set there what is missing.",
    );
    expect(within(dialog).getByRole("button", { name: "OK" })).toBeVisible();
  });

  it("TEST-FE-2313 the Unit page shows the building only with two or more buildings; Change building asks a reason and moves the Unit; a Unit with renting history is refused and says so (DL-250)", async () => {
    window.location.hash = "#/units/unit-U201";
    const before = { ...unit("U201"), building_id: "building-1" };
    show(unitApi({ get: vi.fn().mockResolvedValue(before) }), {
      buildings: buildingApi([ONE]),
    });
    let details = (
      await screen.findByRole("heading", { name: "Unit details" })
    ).closest("section");
    if (details === null) throw new Error("no details card");
    expect(details).not.toHaveTextContent("Building");
    cleanup();

    window.location.hash = "#/units/unit-U201";
    const moveUnit = vi
      .fn()
      .mockRejectedValueOnce(new BuildingRefusedError())
      .mockResolvedValueOnce({
        unit_id: "unit-U201",
        building_id: "building-2",
        version: before.version + 1,
      });
    show(unitApi({ get: vi.fn().mockResolvedValue(before) }), {
      buildings: buildingApi([ONE, TWO], moveUnit),
    });
    details = (
      await screen.findByRole("heading", { name: "Unit details" })
    ).closest("section");
    if (details === null) throw new Error("no details card");
    await waitFor(() => {
      expect(details).toHaveTextContent("BuildingCHETANA Residence");
    });
    fireEvent.click(
      within(details).getByRole("button", { name: "Change building" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Change building · U201",
    });
    expect(within(dialog).getByLabelText("Building")).toHaveValue("building-2");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      within(dialog).getByText("Give the reason for the change."),
    ).toBeInTheDocument();
    expect(moveUnit).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "Unit is in the new building" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText(
        "This Unit has had a Lease, Reservation or short stay, so it stays in its building.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Unit U201 is now in Building Two."),
    ).toBeInTheDocument();
    expect(moveUnit).toHaveBeenLastCalledWith(
      before,
      "building-2",
      "Unit is in the new building",
    );
  });

  it("TEST-FE-2317 with two buildings and All buildings the Units list has a Building column; a building chosen in the side menu shows only its Units and starts the New Unit Building box (DL-250 step 3)", async () => {
    const mine = [
      { ...unit("U101"), building_id: "building-1" },
      { ...unit("B101"), building_id: "building-2" },
    ];
    const client = unitApi({
      list: vi.fn().mockResolvedValue({
        items: mine,
        next_cursor: null,
        can_manage: true,
      }),
    });
    show(client, {
      buildings: buildingApi([ONE, TWO]),
      menuBuildings: [ONE, TWO],
    });
    await screen.findByRole("link", { name: "B101" });
    await waitFor(() => {
      expect(
        screen.getAllByRole("columnheader").map((cell) => cell.textContent),
      ).toContain("Building");
    });
    expect(rowOf("B101")).toHaveTextContent("Building Two");
    expect(rowOf("U101")).toHaveTextContent("CHETANA Residence");

    fireEvent.change(screen.getByLabelText("Building"), {
      target: { value: "building-2" },
    });
    expect(screen.queryByRole("link", { name: "U101" })).toBeNull();
    expect(screen.getByRole("link", { name: "B101" })).toBeInTheDocument();
    expect(
      screen.getAllByRole("columnheader").map((cell) => cell.textContent),
    ).not.toContain("Building");
    fireEvent.click(screen.getByRole("button", { name: "New Unit" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByLabelText("Building")).toHaveValue(
      "building-2",
    );
  });
});

describe("New Unit when the list of buildings is slow or cannot be read (tasks T110 and T111)", () => {
  type BuildingsRead = BuildingApi["list"];

  const FIRST = place("building-1", "Building One", 4);
  const SECOND = place("building-2", "Building Two");
  const THIRD = place("building-3", "Building Three");
  const BOTH = "Building One, Building Two";
  const READING = "Loading the list of buildings…";
  const OLD_LIST =
    "The list of buildings could not be loaded, so this list may be old. Press Retry.";
  const ASKS = "Choose the building.";
  const NO_CHOICE =
    "You cannot choose the building. This Unit will be saved in the first building. If that is wrong, ask a person with Settings access to move it before it is rented.";
  const CHECK_PAGE =
    "Check the page of the Unit, and set there what is missing.";
  const NO_SETTINGS = new Set(["units.read", "utility.read"]);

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

  const list = (...items: Building[]) => ({ items, can_manage: true });
  const good: BuildingsRead = () => Promise.resolve(list(FIRST, SECOND));
  const single: BuildingsRead = () => Promise.resolve(list(FIRST));
  const broken: BuildingsRead = () => Promise.reject(new Error("offline"));

  /** A read of the buildings that answers or fails when the test says so. */
  function later() {
    let answer: (value: ReturnType<typeof list>) => void = () => undefined;
    let fail: (reason: Error) => void = () => undefined;
    const promise = new Promise<ReturnType<typeof list>>((resolve, reject) => {
      answer = resolve;
      fail = reject;
    });
    return { read: () => promise, answer, fail };
  }

  /** Lets every answer that is ready reach the screen. */
  async function settled() {
    for (let round = 0; round < 4; round += 1)
      await act(async () => {
        await new Promise((done) => {
          setTimeout(done, 0);
        });
      });
  }

  const nameOf = (id: string | null | undefined) =>
    [FIRST, SECOND, THIRD].find((item) => item.building_id === id)?.name_en ??
    "a building that the app does not know";

  /** The Units page beside the menu's Building switch. The two read the buildings apart from each
   * other, as in the app. The server puts a new Unit in `home`. */
  async function openUnits(options: {
    page: BuildingsRead;
    menu?: BuildingsRead;
    choose?: string;
    home?: string;
    moveUnit?: BuildingApi["moveUnit"];
    rights?: ReadonlySet<string> | null;
  }) {
    window.localStorage.clear();
    window.location.hash = "#/units";
    const home = options.home ?? "building-1";
    const created = unit("W01", { building_id: home });
    const pageReads = vi.fn(options.page);
    const menuReads = vi.fn(options.menu ?? good);
    const unitReads = vi.fn<UnitApi["list"]>(() =>
      Promise.resolve({ items: units, next_cursor: null, can_manage: true }),
    );
    const create = vi.fn<UnitApi["create"]>(() => Promise.resolve(created));
    const moveUnit = vi.fn<BuildingApi["moveUnit"]>(
      options.moveUnit ??
        ((moved, buildingId) =>
          Promise.resolve({
            unit_id: moved.unit_id,
            building_id: buildingId,
            version: moved.version + 1,
          })),
    );
    const client = unitApi({
      list: unitReads,
      create,
      get: () => Promise.resolve(unit("U201", { building_id: "building-2" })),
    });
    const page = {
      buildingApi: { list: pageReads, moveUnit },
      invoiceApi: invoiceApi([]),
      leaseApi: leaseApi(),
      reservationApi: reservationApi(),
      servicesApi: servicesApi(),
      utilityApi: utilityApi(),
    };
    const menuApi = { list: menuReads };
    const tree = (active: boolean) => (
      <BuildingChoiceProvider
        buildingApi={menuApi}
        propertyId="property-1"
        refreshKey="units"
        unitApi={client}
      >
        <BuildingSwitch language="en" />
        <UnitsPage
          {...page}
          active={active}
          capabilities={options.rights ?? null}
          language="en"
          propertyId="property-1"
          unitApi={client}
        />
      </BuildingChoiceProvider>
    );
    const view = render(tree(true));
    await settled();
    if (options.choose !== undefined) {
      fireEvent.change(screen.getByRole("combobox", { name: "Building" }), {
        target: { value: options.choose },
      });
      await settled();
    }
    return {
      create,
      moveUnit,
      pageReads,
      unitReads,
      /** Another page of the app, then Units again: the page reads its lists again. */
      openAgain: async () => {
        view.rerender(tree(false));
        await settled();
        view.rerender(tree(true));
        await settled();
      },
      reads: () =>
        `the page ${String(pageReads.mock.calls.length)}, the menu ${String(menuReads.mock.calls.length)}, the Units ${String(unitReads.mock.calls.length)}`,
      /** The building that the new Unit is in on the server. */
      savedIn: () =>
        create.mock.calls.length === 0
          ? "no building, because it was not saved"
          : nameOf(moveUnit.mock.calls.at(-1)?.[1] ?? home),
    };
  }
  type Opened = Awaited<ReturnType<typeof openUnits>>;

  /** Opens New Unit and types a number, a floor and a note. */
  async function openWindow() {
    fireEvent.click(await screen.findByRole("button", { name: "New Unit" }));
    const dialog = screen.getByRole("dialog");
    for (const [label, value] of [
      [/^Unit number/, "W01"],
      [/^Floor/, "FLOOR-F002"],
      [/^Notes/, "Near the stairs"],
    ] as const)
      fireEvent.change(within(dialog).getByLabelText(label), {
        target: { value },
      });
    await settled();
  }

  function buildingBox(): HTMLSelectElement | null {
    const dialog = screen.queryByRole("dialog");
    return dialog === null
      ? null
      : within(dialog).queryByLabelText<HTMLSelectElement>(/^Building/);
  }

  const windowText = () => screen.queryByRole("dialog")?.textContent ?? "";

  const retryButton = () => {
    const dialog = screen.queryByRole("dialog");
    return dialog === null
      ? null
      : within(dialog).queryByRole("button", { name: "Retry" });
  };

  /** The Building box of the window and the buildings that it offers. */
  function boxNow(): string {
    if (screen.queryByRole("dialog") === null) return "no New Unit window";
    const box = buildingBox();
    if (box === null) return "no Building box";
    const offered = [...box.options]
      .filter((option) => option.value !== "")
      .map((option) => option.textContent)
      .join(", ");
    return `a Building box on "${box.selectedOptions[0]?.textContent ?? ""}" of ${offered}`;
  }
  const boxOn = (shown: string, offered = BOTH) =>
    `a Building box on "${shown}" of ${offered}`;

  /** What the window says about the list of buildings. */
  function noticeNow(): string {
    const said = [OLD_LIST, READING].filter((words) =>
      windowText().includes(words),
    );
    return `${said.length === 0 ? "no notice" : said.join(" and ")}, ${retryButton() === null ? "no Retry" : "Retry"}`;
  }
  const NO_NOTICE = "no notice, no Retry";
  const FAILED = `${OLD_LIST}, Retry`;

  function same(state: string, what: string, wanted: string, found: string) {
    expect
      .soft(
        found,
        `The list of buildings ${state}: ${what}; expected "${wanted}"; found "${found}"`,
      )
      .toBe(wanted);
  }

  function windowIs(state: string, box: string, notice: string) {
    same(state, `New Unit shows ${boxNow()}`, box, boxNow());
    same(state, "the notice in New Unit is wrong", notice, noticeNow());
  }

  async function pressSave() {
    const dialog = screen.queryByRole("dialog");
    if (dialog === null) return;
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await settled();
  }

  /** Presses Save and measures the building that the new Unit is in, and what was typed. */
  async function savesIn(
    app: Opened,
    state: string,
    chosen: string,
    expected: string,
  ) {
    const box = buildingBox() === null ? "no Building box" : "a Building box";
    await pressSave();
    const found = app.savedIn();
    expect
      .soft(
        found,
        `${chosen} was chosen, but the new Unit stays in ${found}: New Unit shows ${box} (the list of buildings ${state})`,
      )
      .toBe(expected);
    const sent = app.create.mock.calls[0]?.[1];
    same(
      state,
      "what was typed in New Unit was not kept",
      "W01, FLOOR-F002, Near the stairs",
      [sent?.unit_number, sent?.floor_item_id, sent?.notes].join(", "),
    );
  }

  /** Presses Retry in the window as a person does; false when there is none. */
  async function pressRetry(): Promise<boolean> {
    const retry = retryButton();
    if (retry === null) return false;
    retry.focus();
    fireEvent.click(retry);
    await settled();
    return true;
  }

  it("TEST-FE-3013 (UX-42, UX-45, DL-250) New Unit saves in the building that its Building box shows, also while the list of buildings is read, when it could not be loaded, and when a later read fails: the box keeps the last good list, and a notice with Retry stands in the window and keeps what was typed; a building that was removed is asked again; a person without Settings access reads where the Unit goes; a move with no clear answer is not called refused; the Unit page keeps its building; a business with one building sees and reads nothing more", async () => {
    // ---- the page's own first read still runs, then it answers ----
    let state = "is still being read";
    for (const answers of [false, true]) {
      const slow = later();
      const app = await openUnits({ page: slow.read, choose: "building-2" });
      await openWindow();
      if (answers) {
        state = "was read while the window was open";
        slow.answer(list(FIRST, SECOND));
        await settled();
      }
      same(
        state,
        `New Unit shows ${boxNow()}`,
        boxOn("Building Two"),
        boxNow(),
      );
      same(
        state,
        "New Unit says that the list failed",
        "no",
        windowText().includes(OLD_LIST) ? "yes" : "no",
      );
      await savesIn(app, state, "Building Two", "Building Two");
      cleanup();
    }

    // ---- the first read fails: the notice, and Save stays on ----
    state = "could not be loaded";
    let app = await openUnits({ page: broken, choose: "building-2" });
    await openWindow();
    windowIs(state, boxOn("Building Two"), FAILED);
    await savesIn(app, state, "Building Two", "Building Two");
    cleanup();

    // ---- Retry fails, then it works; the window and what was typed stay ----
    const second = later();
    const third = later();
    app = await openUnits({
      page: vi
        .fn<BuildingsRead>()
        .mockImplementationOnce(broken)
        .mockImplementationOnce(second.read)
        .mockImplementationOnce(third.read)
        .mockImplementation(good),
      choose: "building-2",
    });
    await openWindow();
    const unitReads = app.unitReads.mock.calls.length;
    if (await pressRetry()) {
      state = "is read by Retry";
      windowIs(state, boxOn("Building Two"), `${READING}, Retry`);
      same(
        state,
        "the focus is lost",
        "on a control",
        document.activeElement === document.body ? "lost" : "on a control",
      );
      same(
        state,
        "Retry reads something else than the buildings, or not once",
        `the buildings 2, the Units ${String(unitReads)}`,
        `the buildings ${String(app.pageReads.mock.calls.length)}, the Units ${String(app.unitReads.mock.calls.length)}`,
      );
      second.fail(new Error("offline"));
      await settled();
      state = "failed a second time";
      windowIs(state, boxOn("Building Two"), FAILED);
      if (await pressRetry()) {
        third.answer(list(FIRST, SECOND));
        await settled();
        state = "was read by Retry";
        windowIs(state, boxOn("Building Two"), NO_NOTICE);
        same(
          state,
          "the focus did not go to the Building box when the notice went",
          "yes",
          buildingBox() !== null && document.activeElement === buildingBox()
            ? "yes"
            : "no",
        );
      }
      await savesIn(app, state, "Building Two", "Building Two");
    }
    cleanup();

    // ---- all read, and a later read that fails: the good list is not thrown away ----
    for (const fails of [false, true])
      for (const choose of [undefined, "building-2"]) {
        state = fails ? "failed after a good read" : "was read";
        app = await openUnits({
          page: vi
            .fn<BuildingsRead>()
            .mockImplementationOnce(good)
            .mockImplementation(fails ? broken : good),
          choose,
        });
        await app.openAgain();
        await openWindow();
        const shown = choose === undefined ? "Building One" : "Building Two";
        windowIs(state, boxOn(shown), fails ? FAILED : NO_NOTICE);
        await savesIn(app, state, choose === undefined ? "All" : shown, shown);
        cleanup();
      }

    // ---- the building in the box was removed: the box never jumps to another one ----
    const newer = later();
    app = await openUnits({
      page: vi
        .fn<BuildingsRead>()
        .mockImplementationOnce(broken)
        .mockImplementationOnce(newer.read)
        .mockImplementation(good),
      choose: "building-2",
    });
    await openWindow();
    if (await pressRetry()) {
      newer.answer(list(FIRST, { ...SECOND, removed: true }, THIRD));
      await settled();
      state = "was read by Retry, and Building Two was removed";
      windowIs(
        state,
        boxOn("Choose a building", "Building One, Building Three"),
        NO_NOTICE,
      );
      await pressSave();
      same(
        state,
        "Save does not ask for the building",
        `asks, sent 0 times`,
        `${windowText().includes(ASKS) ? "asks" : "does not ask"}, sent ${String(app.create.mock.calls.length)} times`,
      );
      const box = buildingBox();
      if (box !== null)
        fireEvent.change(box, { target: { value: "building-3" } });
      await savesIn(app, state, "Building Three", "Building Three");
    }
    cleanup();

    // ---- no Settings access: no box, and the window says where the Unit goes ----
    for (const [read, page] of [
      ["was read", good],
      ["could not be loaded", broken],
    ] as const) {
      state = `${read}, and the person has no Settings access`;
      app = await openUnits({ page, rights: NO_SETTINGS });
      await openWindow();
      same(state, "New Unit shows a box", "no Building box", boxNow());
      same(
        state,
        "New Unit does not say that the Unit goes to the first building",
        "says it",
        windowText().includes(NO_CHOICE) ? "says it" : "says nothing",
      );
      await pressSave();
      same(state, "the Unit is moved", "Building One", app.savedIn());
      cleanup();
    }

    // ---- the Unit is saved, but its move is refused or gets no clear answer ----
    for (const { what, home, error, words } of [
      {
        what: "the move is refused",
        home: "building-1",
        error: new BuildingRefusedError(),
        words: `Saved: Unit W01. Not saved: the building you chose (the Unit is in Building One). ${CHECK_PAGE}`,
      },
      {
        what: "the move is refused, and the app does not know the building of the Unit",
        home: "building-9",
        error: new BuildingRefusedError(),
        words: `Saved: Unit W01. Not saved: the building you chose. ${CHECK_PAGE}`,
      },
      {
        what: "the move gets no clear answer",
        home: "building-1",
        error: new BuildingRequestError(),
        words: `Saved: Unit W01. Not known if saved: the building you chose. ${CHECK_PAGE}`,
      },
    ]) {
      state = `was read, and ${what}`;
      app = await openUnits({
        page: good,
        choose: "building-2",
        home,
        moveUnit: () => Promise.reject(error),
      });
      await openWindow();
      await pressSave();
      const said =
        screen.queryByRole("dialog")?.querySelector('[role="alert"]')
          ?.textContent ?? "nothing";
      same(state, "New Unit says something that is not known", words, said);
      const ok = screen.queryByRole("button", { name: "OK" });
      if (ok !== null) fireEvent.click(ok);
      await settled();
      same(
        state,
        "OK does not open the page of the Unit, or the Unit is sent twice",
        "#/units/unit-W01, sent 1 times, moved 1 times",
        `${window.location.hash}, sent ${String(app.create.mock.calls.length)} times, moved ${String(app.moveUnit.mock.calls.length)} times`,
      );
      cleanup();
    }

    // ---- the page of one Unit (BLD-07) ----
    for (const [read, page] of [
      ["was read", good],
      ["is still being read", later().read],
      ["could not be loaded", broken],
      [
        "failed after a good read",
        vi
          .fn<BuildingsRead>()
          .mockImplementationOnce(good)
          .mockImplementation(broken),
      ],
    ] as const) {
      app = await openUnits({ page });
      act(() => {
        window.location.hash = "#/units/unit-U201";
      });
      await settled();
      await app.openAgain();
      const details = (
        await screen.findByRole("heading", { name: "Unit details" })
      ).closest("section");
      if (details === null) throw new Error("no details card");
      same(
        read,
        "the page of Unit U201 does not show its building",
        "Building Two, with Change building",
        `${details.textContent.includes("BuildingBuilding Two") ? "Building Two" : "no building"}, ${within(details).queryByRole("button", { name: "Change building" }) === null ? "without" : "with"} Change building`,
      );
      cleanup();
    }

    // ---- the same page, and the old list does not have the building of the Unit ----
    const without: BuildingsRead = () => Promise.resolve(list(FIRST, THIRD));
    for (const [read, page] of [
      [
        "failed after a good read that did not have Building Two",
        vi
          .fn<BuildingsRead>()
          .mockImplementationOnce(without)
          .mockImplementation(broken),
      ],
      [
        "could not be loaded, and the list of the menu does not have Building Two",
        broken,
      ],
    ] as const) {
      app = await openUnits({ page, menu: without });
      act(() => {
        window.location.hash = "#/units/unit-U201";
      });
      await settled();
      await app.openAgain();
      const details = (
        await screen.findByRole("heading", { name: "Unit details" })
      ).closest("section");
      if (details === null) throw new Error("no details card");
      const fact = [...details.querySelectorAll(".ui-fact")].find(
        (place) => place.querySelector("small")?.textContent === "Building",
      );
      same(
        read,
        "the page of Unit U201 says that its building is not recorded, but it is recorded and only missing from the old list",
        'does not say "Not recorded"',
        `${fact?.textContent.includes("Not recorded") ? "says" : "does not say"} "Not recorded"`,
      );
      cleanup();
    }

    // ---- one building, as today: no box, no words and no more reads ----
    for (const [read, page] of [
      ["has one building", single],
      ["failed for a business with one building", broken],
    ] as const)
      for (const rights of [null, NO_SETTINGS]) {
        state = `${read}${rights === null ? "" : ", and the person has no Settings access"}`;
        app = await openUnits({ page, menu: page, rights });
        const READS = "the page 1, the menu 1, the Units 1";
        same(state, "the reads of the Units page", READS, app.reads());
        await openWindow();
        windowIs(state, "no Building box", NO_NOTICE);
        same(
          state,
          "New Unit speaks of buildings",
          "no",
          /building/i.test(windowText()) ? "yes" : "no",
        );
        same(state, "New Unit reads more than today", READS, app.reads());
        await savesIn(app, state, "Nothing", "Building One");
        same(
          state,
          "the Unit is moved",
          "0",
          String(app.moveUnit.mock.calls.length),
        );
        cleanup();
      }
  });
});

describe("The page of one Unit when a read or a save fails (task T130)", () => {
  // The words of the page about its own read.
  const NOT_FOUND = "This Unit was not found. Go back to the Units list.";
  const NOT_LOADED =
    "This Unit could not be loaded. Check the connection and press Retry.";
  const NO_RIGHT =
    "Your account cannot see this Unit. Ask the Owner if you need it.";
  const SIGNED_OUT =
    "Your sign-in has ended, so this Unit could not be loaded. Reload the page and sign in again.";
  const KINDS = [NOT_FOUND, NOT_LOADED, NO_RIGHT, SIGNED_OUT];

  // The message box after a change.
  const IS_SAVED = "Your change is saved. Do not make it again.";
  const IS_UNKNOWN = "It is not known if your change was saved.";
  const OTHER_FIRST = "Someone else changed this Unit first.";
  // Too much to say: a part of the change can be saved, and the page does not know it.
  const IS_REFUSED =
    "Someone else changed this Unit first, so your change was not saved.";
  const READING = "This Unit is read again…";
  const NOT_AGAIN =
    "This Unit could not be loaded again. This page may be old. Press Retry.";
  const AS_IT_IS =
    "This is the Unit as it is now. Check it before you try again.";
  const NEW_DETAILS = "Its latest details are shown now; try again if needed.";
  const BOX = [
    IS_SAVED,
    IS_UNKNOWN,
    OTHER_FIRST,
    IS_REFUSED,
    READING,
    NOT_AGAIN,
    AS_IT_IS,
    NEW_DETAILS,
    NOT_FOUND,
    NOT_LOADED,
  ];

  // The words about the Leases and the Reservations.
  const VACANT =
    "This Unit is vacant. It can be reserved, or a Lease can be drafted for a walk-in Customer.";
  const NO_LEASE_RIGHT =
    "Your account cannot read Leases or Reservations for this Unit.";
  const LEASES_FAILED =
    "The Leases or the Reservations of this Unit could not be loaded, so one may be missing on this page. Press Retry.";
  const LEASE_WORDS = [VACANT, NO_LEASE_RIGHT, LEASES_FAILED];
  const CARD_FAILED = "The Leases could not be loaded.";

  // The words about the Settings lists, which have the names of a View and of the features.
  const LISTS_FAILED =
    "The Settings lists could not be loaded, so some names and change buttons on this page are missing.";
  const LISTS_FAILED_READER =
    "The Settings lists could not be loaded, so some names on this page are missing.";
  const LISTS_OLD =
    "The Settings lists could not be loaded again, so some names on this page may be old.";
  const NAMES = "View River view; features Bedroom ×1";
  const NO_NAMES = "View Name not loaded; features Name not loaded ×1";

  // The words of the windows.
  const NOT_CLEAR =
    "The app did not get a clear answer, so it is not known if this was saved.";
  const PRESS_CANCEL = "Press Cancel and check the Unit before you try again.";
  const CHECK_LIST =
    "Press Cancel and check the list of Units before you try again.";
  const NOT_SAVED =
    "The change was not saved. Retry when the service is available.";
  const CHECK_DETAILS =
    "Check the Unit details. The Unit number may already be used, or a list item may have been removed.";
  const HALF_UNKNOWN =
    "For rent is saved. It is not known if the other changes were saved.";
  const HALF_REFUSED = "For rent is saved. The other changes are not.";

  /** No connection, an answer that cannot be read, or the status of the answer. */
  type Fault = "lost" | "unreadable" | number;
  type Route =
    | "unit"
    | "unitLeases"
    /** The History of a Unit. */
    | "timeline"
    /** The Units of the whole list; without them the list has no Reservations either. */
    | "units"
    | "leases"
    | "reservations"
    /** The Settings lists. */
    | "setup"
    /** The Services of the Property. */
    | "services"
    /** The first save of New Unit. */
    | "create"
    /** The details and the status. */
    | "save"
    | "forRent"
    /** A change of the Rent and Services or of the features. */
    | "terms";
  const UNCLEAR: readonly (readonly [string, Fault])[] = [
    ["a lost connection", "lost"],
    ["an error of the server (500)", 500],
    ["an answer that cannot be read", "unreadable"],
  ];

  interface Start {
    unit?: UnitResource;
    leases?: LeaseResource[];
    /** The lines of the History that the server has; none when it is left out. */
    events?: UnitTimelineEvent[];
    faults?: Partial<Record<Route, Fault>>;
    rights?: ReadonlySet<string> | null;
    /** False: the server says that this person may not change Units. */
    mayChange?: boolean;
    /** The address that is opened; the page of the Unit when it is left out. */
    address?: string;
  }

  const cookie = (value: string) => {
    Object.defineProperty(document, "cookie", { configurable: true, value });
  };

  beforeEach(() => {
    problems.clear();
    // The app sends no save without a sign-in token; this one is made up.
    cookie("__Host-prm_csrf=made-up-token");
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, "cookie");
  });

  /** Lets every answer that is ready reach the screen. */
  async function settled() {
    for (let round = 0; round < 4; round += 1)
      await act(async () => {
        await new Promise((done) => {
          setTimeout(done, 0);
        });
      });
  }

  /** A made-up server behind the real clients. It keeps one Unit with its version, so a save with
   * an old version gets 412, and a save whose answer is lost is still saved. */
  function madeUpServer(start: Start) {
    const mayChange = start.mayChange ?? true;
    const server = {
      unit:
        start.unit ??
        unit("U201", { building_id: "building-1", can_manage: mayChange }),
      events: [...(start.events ?? [])],
      faults: { ...start.faults },
      /** While this is set, a read of the Unit waits for it. */
      hold: null as Promise<void> | null,
      /** While this is set, a read of the Units list waits for it. */
      holdList: null as Promise<void> | null,
      /** While this is set, a read of the Services waits for it. */
      holdServices: null as Promise<void> | null,
      /** While this is set, the answer to the first save of New Unit waits for it. */
      holdCreate: null as Promise<void> | null,
      unitReads: 0,
      historyReads: 0,
      listReads: 0,
      serviceReads: 0,
      writes: [] as string[],
    };
    const good = (data: unknown) =>
      Promise.resolve(
        new Response(
          JSON.stringify({ data, page: { next_cursor: null }, meta: {} }),
          { status: 200 },
        ),
      );
    const failed = (fault: Fault): Promise<Response> =>
      fault === "lost"
        ? Promise.reject(new TypeError("Failed to fetch"))
        : Promise.resolve(
            fault === "unreadable"
              ? new Response("made up: this is not JSON", { status: 200 })
              : new Response("{}", { status: fault }),
          );
    const read = (route: Route, data: unknown) => {
      const fault = server.faults[route];
      return fault === undefined ? good(data) : failed(fault);
    };
    const write = (
      route: Route,
      name: string,
      init: RequestInit,
      change: Partial<UnitResource>,
    ) => {
      const version =
        new Headers(init.headers).get("If-Match")?.replaceAll('"', "") ?? "";
      server.writes.push(`${name} with version ${version}`);
      const fault = server.faults[route];
      if (typeof fault === "number" && fault < 500) return failed(fault);
      if (version !== String(server.unit.version)) return failed(412);
      server.unit = {
        ...server.unit,
        ...change,
        version: server.unit.version + 1,
      };
      return fault === undefined ? good(server.unit) : failed(fault);
    };
    const page = (items: unknown[]) => ({
      items,
      next_cursor: null,
      can_manage: mayChange,
    });
    const answer: typeof fetch = async (input, init = {}) => {
      const address =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const url = new URL(address, "http://made-up.test");
      const own = `/units/${server.unit.unit_id}`;
      const sent = (
        typeof init.body === "string" ? JSON.parse(init.body) : {}
      ) as Record<string, unknown>;
      // Every Property of this server has the same Unit and the same lists.
      const path = url.pathname.replace("/property-2/", "/property-1/");
      switch (`${init.method ?? "GET"} ${path}`) {
        case `GET ${own}`:
          server.unitReads += 1;
          if (server.hold !== null) await server.hold;
          return read("unit", server.unit);
        case `GET ${own}/timeline`:
          server.historyReads += 1;
          return read("timeline", page(server.events));
        case `PATCH ${own}`: {
          const change = { ...sent };
          delete change.reason;
          return write("save", "the details", init, change);
        }
        case `PUT ${own}/for-rent`:
          return write("forRent", "For rent", init, {
            for_rent: sent.for_rent === true,
          });
        case `PUT ${own}/rent-terms`:
        case `PUT ${own}/features`:
          return read("terms", server.unit);
        case "GET /properties/property-1/units": {
          server.listReads += 1;
          // The list is as it was when it was asked for, also when it comes late.
          const asked = server.unit;
          if (server.holdList !== null) await server.holdList;
          return read("units", page([asked]));
        }
        case "POST /properties/property-1/units":
          server.writes.push("a new Unit");
          return read("create", server.unit);
        case "GET /properties/property-1/unit-setup":
          return read("setup", lists);
        case "GET /properties/property-1/buildings":
          return good(page([ONE]));
        case "GET /properties/property-1/reservations":
          return read(
            "reservations",
            page(server.unit.status === "RESERVED" ? [reservation] : []),
          );
        case "GET /api/v1/properties/property-1/leases":
          return read(
            url.searchParams.has("unit_id") ? "unitLeases" : "leases",
            start.leases ?? [],
          );
        default:
          return failed(404);
      }
    };
    return { server, answer, good, failed };
  }
  type Server = ReturnType<typeof madeUpServer>["server"];

  /** Opens the page of the Unit on a made-up server with one building. */
  async function openPage(start: Start = {}): Promise<Server> {
    cleanup();
    const { server, answer } = madeUpServer(start);
    vi.stubGlobal("fetch", answer);
    window.location.hash = start.address ?? `#/units/${server.unit.unit_id}`;
    const options: ShowOptions = {
      buildings: realBuildingApi,
      capabilities: start.rights ?? null,
      leases: realLeaseApi,
      reservations: realReservationApi,
    };
    const shown = show(realUnitApi, options);
    showProperty = (propertyId) => {
      shown.rerender(unitsPage(realUnitApi, options, propertyId));
    };
    await settled();
    return server;
  }

  /** Gives the open page another Property, as the app does: the page is not made new. */
  let showProperty: (propertyId: string) => void = () => undefined;
  async function openProperty(propertyId: string) {
    showProperty(propertyId);
    await settled();
  }

  /** Goes to another address of the app. */
  async function goTo(address: string) {
    window.location.hash = address;
    await settled();
  }

  /** Those of these sentences that are on the screen now. */
  const found = (sentences: string[]) =>
    sentences
      .filter((words) => document.body.textContent.includes(words))
      .join(" ") || "nothing";

  // Selectors here, because a query by role over the whole page is slow, and it runs often.
  const dialogNow = () =>
    document.querySelector<HTMLElement>('[role="dialog"]');

  /** The number of the Unit is the title of the page. */
  const unitShown = () =>
    [...document.querySelectorAll("h1")].some((title) =>
      /^[UW]\d+/.test(title.textContent),
    );

  /** The buttons with this name that can be pressed. */
  const buttons = (name: string, root: HTMLElement = document.body) =>
    [...root.querySelectorAll("button")].filter(
      (button) =>
        button.textContent.trim() === name && !button.matches(":disabled"),
    );

  /** Presses a button as a person does; false when there is none that is on. */
  async function press(name: string, root?: HTMLElement): Promise<boolean> {
    const [button] = buttons(name, root);
    if (button === undefined) return false;
    button.focus();
    fireEvent.click(button);
    await settled();
    return true;
  }

  /** The Retry of the page itself, not one of a card; `withCards` counts those too. */
  function retryNow(withCards = false): string {
    const count = buttons("Retry").filter(
      (button) => withCards || button.closest(".ui-card") === null,
    ).length;
    return count === 0
      ? "no Retry"
      : count === 1
        ? "Retry"
        : `${String(count)} Retry buttons`;
  }

  const ALL_CHANGES = [
    "Change status",
    "Update Unit",
    "Change",
    "Change",
    "Edit features",
  ];
  /** The buttons that change the Unit. */
  function changesNow(): string {
    if (!unitShown()) return "the Unit is not on the page";
    const on = [...new Set([...ALL_CHANGES, "Change building"])].flatMap(
      (name) => buttons(name).map(() => name),
    );
    if (on.length === 0) return "change buttons off";
    return on.filter((name) => name !== "Change building").join() ===
      ALL_CHANGES.join()
      ? "change buttons on"
      : `only these change buttons on: ${on.join(", ")}`;
  }

  function focusNow(): string {
    const active = document.activeElement;
    if (active === null || active === document.body) return "the focus is lost";
    return active.matches(":disabled")
      ? "the focus is on a button that is off"
      : "the focus is kept";
  }
  const FOCUS = "the focus is kept";

  /** The whole text of the warning of the page itself, in the order a person reads it; `withCards`
   * reads those in a card too. */
  const warning = (withCards = false) =>
    [...document.querySelectorAll(".ui-notice.warn > p")]
      .filter((words) => withCards || words.closest(".ui-card") === null)
      .map((words) => words.textContent)
      .join(" ") || "nothing";

  /** Is the focus on the message box, so that a person hears and sees why the button is gone? */
  function focusOnMessage(): string {
    const active = document.activeElement;
    return active !== null &&
      active !== document.body &&
      active.querySelector(":scope > .ui-notice.warn") !== null
      ? ON_MESSAGE
      : focusNow();
  }
  const ON_MESSAGE = "the focus is on the message";

  // What is wrong, and where: one run names every point, and the same fault is one line.
  const problems = new Map<string, Set<string>>();
  function same(state: string, wanted: string, now: string) {
    if (now === wanted) return;
    const fault = `expected "${wanted}"; found "${now}"`;
    problems.set(fault, (problems.get(fault) ?? new Set<string>()).add(state));
  }
  function nothingIsWrong() {
    const lines = [...problems].map(
      ([fault, states]) => `${[...states].join(" / ")}: ${fault}`,
    );
    expect(lines.length, `\n${lines.join("\n")}\n`).toBe(0);
  }

  /** What the message box says, Retry, and the buttons that change the Unit. */
  function pageIs(
    state: string,
    words: string,
    retry: "Retry" | "no Retry",
    changes: "on" | "off",
  ) {
    same(
      state,
      `${words}; ${retry}; change buttons ${changes}`,
      `${found(BOX)}; ${retryNow()}; ${changesNow()}`,
    );
  }

  /** A window that changes the Unit, and what the page shows after the change. */
  interface ChangeWindow {
    button: string;
    label: string;
    fill: (dialog: HTMLElement) => void;
    saved: string;
    shows: string;
  }
  const UPDATE: ChangeWindow = {
    button: "Update Unit",
    label: "Update Unit",
    fill: (dialog) => {
      fireEvent.change(within(dialog).getByLabelText("Notes"), {
        target: { value: "Near the stairs" },
      });
    },
    saved: "Unit U201 updated.",
    shows: "Near the stairs",
  };
  const STATUS: ChangeWindow = {
    button: "Change status",
    label: "Change status",
    fill: (dialog) => {
      fireEvent.click(within(dialog).getByRole("radio", { name: "Cleaning" }));
      fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
        target: { value: "Made-up reason" },
      });
    },
    saved: "U201 is now Cleaning.",
    shows: "Being cleaned after a move-out.",
  };
  const FOR_RENT: ChangeWindow = {
    button: "Change",
    label: "Change For rent",
    fill: (dialog) => {
      fireEvent.click(within(dialog).getByLabelText("Not for rent"));
    },
    saved: "U201 is not for rent now.",
    shows: "For rentNot for rent",
  };

  /** Opens a window, fills it in and presses Save. */
  async function save(change: ChangeWindow) {
    await press(change.button);
    const dialog = dialogNow();
    if (dialog === null) return;
    change.fill(dialog);
    await press("Save", dialog);
  }

  function windowSays(): string {
    const dialog = dialogNow();
    if (dialog === null) return "the window is closed";
    return (
      [...dialog.querySelectorAll('[role="alert"]')]
        .map((alert) => alert.textContent)
        .join(" ") || "nothing"
    );
  }

  /** The reads of the Unit, of the Units list or of the Services, or the answer to the first save of
   * New Unit, wait until the test lets them go. */
  function holdReads(
    server: Server,
    which: "hold" | "holdList" | "holdServices" | "holdCreate" = "hold",
  ) {
    let release: () => void = () => undefined;
    server[which] = new Promise<void>((resolve) => {
      release = resolve;
    });
    return async () => {
      server[which] = null;
      release();
      await settled();
    };
  }

  /** Presses the Retry of the page; false when there is none. */
  const pressRetry = (withCards = false) =>
    retryNow(withCards) === "no Retry"
      ? Promise.resolve(false)
      : press("Retry");

  /** Someone else changed the Unit first: the window closes, and "Its latest details are shown now"
   * comes only when they are there. */
  async function saveConflict(change: ChangeWindow, readFails: boolean) {
    const server = await openPage();
    const other = "Made-up note of another person";
    server.unit = { ...server.unit, version: 3, notes: other };
    const letGo = holdReads(server);
    await save(change);
    const state = `${change.label}, someone else was first`;
    same(
      `${state} (is the window closed)`,
      "the window is closed",
      windowSays(),
    );
    pageIs(
      `${state}, while the Unit is read`,
      `${OTHER_FIRST} ${READING}`,
      "no Retry",
      "off",
    );
    same(
      `${state}, while the Unit is read (the focus)`,
      ON_MESSAGE,
      focusOnMessage(),
    );
    if (readFails) server.faults.unit = "lost";
    await letGo();
    if (readFails) {
      pageIs(
        `${state}, and the read fails`,
        `${OTHER_FIRST} ${NOT_AGAIN}`,
        "Retry",
        "off",
      );
      delete server.faults.unit;
      if (!(await pressRetry())) return;
    }
    const whole = `${OTHER_FIRST} ${NEW_DETAILS}`;
    pageIs(
      `${state}, and the Unit is read${readFails ? " by Retry" : ""}`,
      whole,
      "no Retry",
      "on",
    );
    same(
      `${state}, and the Unit is read (are the new details there)`,
      `${whole} ${other}`,
      found([whole, other]),
    );
    same(
      `${state}, and the Unit is read (the focus)`,
      ON_MESSAGE,
      focusOnMessage(),
    );
  }

  /** A change that is saved, and the read of the Unit after it fails. */
  async function savedNotRead(change: ChangeWindow) {
    const server = await openPage();
    server.faults.unit = "lost";
    await save(change);
    const state = `${change.label} saved, then a failed read`;
    const there = (words: string) =>
      found([words]) === "nothing" ? "is gone" : "stays";
    same(
      state,
      "the saved message stays, the saved change stays",
      `the saved message ${there(change.saved)}, the saved change ${there(change.shows)}`,
    );
    pageIs(state, `${IS_SAVED} ${NOT_AGAIN}`, "Retry", "on");
    return { server, state };
  }

  /** The words of a card under its heading. */
  function card(name: string): string {
    const heading = [...document.querySelectorAll("h2")].find(
      (title) => title.textContent === name,
    );
    const text = heading?.closest("section")?.textContent;
    return text === undefined ? `no card ${name}` : text.slice(name.length);
  }

  const reservationCard = () =>
    card("Reservation").includes("Lim Srey")
      ? "the card Reservation"
      : "no card Reservation";

  /** Someone else changed Unit U102 first, from one status to another; `before` runs just before
   * Save is pressed in Update Unit. */
  async function conflictOnU102(
    from: UnitResource["status"],
    to: UnitResource["status"],
    before: (server: Server) => void,
    start: Start = {},
  ) {
    const server = await openPage({
      ...start,
      unit: unit("U102", { status: from }),
    });
    server.unit = { ...server.unit, version: 3, status: to };
    before(server);
    await save(UPDATE);
    return server;
  }

  /** The two windows that have their own card, not a button of the page. */
  const CARD_WINDOWS = [
    { name: "Rent and Services", button: "Change", submit: "Save" },
    {
      name: "Edit features",
      button: "Edit features",
      submit: "Save features",
    },
  ] as const;

  /** Opens one of these windows; the server refuses the change, and Cancel closes the window. */
  async function refusedThenCancel(
    server: Server,
    { name, button, submit }: (typeof CARD_WINDOWS)[number],
    state: string,
  ) {
    const heading = [...document.querySelectorAll("h2")].find(
      (title) => title.textContent === name,
    );
    await press(button, heading?.closest("section") ?? undefined);
    server.faults.terms = 422;
    const opened = dialogNow();
    if (opened !== null) await press(submit, opened);
    same(
      `${state}, then ${name} refused (the window)`,
      "Check the Unit details. The Unit number may already be used, or a list item may have been removed.",
      windowSays(),
    );
    const refused = dialogNow();
    if (refused !== null) await press("Cancel", refused);
    same(
      `${state}, then ${name} refused and cancelled (is the window closed)`,
      "the window is closed",
      windowSays(),
    );
  }

  const viewNow = () => {
    const fact = [...document.querySelectorAll(".ui-fact")].find(
      (item) => item.querySelector("small")?.textContent === "View",
    );
    return `View ${fact?.querySelector("b")?.textContent ?? "is not there"}`;
  };
  /** The names on the page that come from the Settings lists. */
  const namesNow = () => {
    const features = [...document.querySelectorAll(".ui-feature-chips li")];
    return `${viewNow()}; features ${features.map((item) => item.textContent).join(", ")}`;
  };

  /** The whole warning of the page, Retry, and the names from the Settings lists. */
  function listsAre(
    state: string,
    words: string,
    retry: "Retry" | "no Retry",
    names: string,
  ) {
    same(
      state,
      `${words}; ${retry}; ${names}`,
      `${warning()}; ${retryNow()}; ${namesNow()}`,
    );
  }

  /** The full History page has one card, and the message box may stand in it. */
  function historyIs(
    state: string,
    words: string,
    retry: "Retry" | "no Retry",
  ) {
    const title = document.querySelector("[data-record-title]")?.textContent;
    const said = [...document.querySelectorAll(".ui-notice.warn > p")]
      .map((item) => item.textContent)
      .join(" ");
    const count = buttons("Retry").length;
    same(
      `The full History page, ${state}`,
      `History · U201: ${words}; ${retry}`,
      `${title ?? "another page"}: ${said || "nothing"}; ${count === 0 ? "no Retry" : count === 1 ? "Retry" : `${String(count)} Retry buttons`}`,
    );
  }

  function saveNow(): string {
    const dialog = dialogNow();
    if (dialog === null) return "no window";
    return buttons("Save", dialog).length === 0 ? "Save off" : "Save on";
  }
  function windowIs(state: string, words: string, button: "on" | "off") {
    same(state, `${words}; Save ${button}`, `${windowSays()}; ${saveNow()}`);
  }
  const pressCancel = () => press("Cancel", dialogNow() ?? undefined);

  /** Closes the window after no clear answer: the Unit and the list are read again, and the
   * buttons that change the Unit stay off until both have answered. */
  async function closeUnclear(
    server: Server,
    state: string,
    change: ChangeWindow,
    close: "Cancel" | "Escape",
    readFails: boolean,
  ) {
    const before = { unit: server.unitReads, list: server.listReads };
    const unitComes = holdReads(server);
    const listComes = holdReads(server, "holdList");
    if (close === "Cancel") await pressCancel();
    else {
      fireEvent.keyDown(document, { key: "Escape" });
      await settled();
    }
    const closed = `${state}, then ${close}`;
    const reads = server.unitReads - before.unit;
    same(
      `${closed} (is it read again)`,
      "the window is closed; new reads: 1 of the Unit, 1 of the list",
      `${windowSays()}; new reads: ${String(reads)} of the Unit, ${String(server.listReads - before.list)} of the list`,
    );
    if (reads === 0) return;
    pageIs(
      `${closed}, while the Unit and the list are read again`,
      `${IS_UNKNOWN} ${READING}`,
      "no Retry",
      "off",
    );
    if (readFails) server.faults.unit = "lost";
    await unitComes();
    if (!readFails)
      pageIs(
        `${closed}, the Unit is read and the list is on its way`,
        `${IS_UNKNOWN} ${READING}`,
        "no Retry",
        "off",
      );
    await listComes();
    if (readFails) {
      pageIs(
        `${closed}, and the read of the Unit fails`,
        `${IS_UNKNOWN} ${NOT_AGAIN}`,
        "Retry",
        "off",
      );
      delete server.faults.unit;
      if (!(await pressRetry())) return;
    }
    const done = `${closed}, and both are read${readFails ? " by Retry" : ""}`;
    pageIs(done, `${IS_UNKNOWN} ${AS_IT_IS}`, "no Retry", "on");
    same(
      `${done} (the Unit as it is now, and the focus)`,
      `${change.shows}, ${ON_MESSAGE}`,
      `${found([change.shows])}, ${focusOnMessage()}`,
    );
  }

  it("TEST-FE-3019 (UX-42, UX-45) the page of one Unit says not found or vacant only when that is so, and a failed read says so, with Retry when that helps", async () => {
    // ---- the first opening ----
    for (const [how, fault, words, retry] of [
      ["a lost connection", "lost", NOT_LOADED, "Retry"],
      ["an error of the server (500)", 500, NOT_LOADED, "Retry"],
      ["an answer that cannot be read", "unreadable", NOT_LOADED, "Retry"],
      ["no right to see it (403)", 403, NO_RIGHT, "no Retry"],
      ["an ended sign-in (401)", 401, SIGNED_OUT, "no Retry"],
      ["no such Unit (404)", 404, NOT_FOUND, "no Retry"],
      ["an address that is no Unit id (422)", 422, NOT_FOUND, "no Retry"],
    ] as const) {
      const server = await openPage({ faults: { unit: fault } });
      const state = `Opened with ${how}`;
      const now = () => `${found(KINDS)}; ${retryNow()}`;
      same(state, `${words}; ${retry}`, now());
      if (fault !== "lost" || !(await pressRetry())) continue;
      same(`${state}, Retry fails too`, `${words}; ${retry}`, now());
      delete server.faults.unit;
      await pressRetry();
      pageIs(`${state}, then Retry works`, "nothing", "no Retry", "on");
    }

    // ---- a change is saved, and the read after it fails ----
    for (const change of [UPDATE, STATUS, FOR_RENT]) {
      const { server, state } = await savedNotRead(change);
      if (change === UPDATE) {
        // The page holds the server's own answer, so the next change has the right version.
        await save(STATUS);
        same(
          `${state}, then Change status (what was sent)`,
          "the details with version 2, the details with version 3",
          server.writes.join(", "),
        );
        continue;
      }
      delete server.faults.unit;
      if (!(await pressRetry())) continue;
      pageIs(`${state}, then Retry works`, "nothing", "no Retry", "on");
      same(
        `${state}, then Retry works (the saved message and the focus)`,
        `${change.saved}, ${FOCUS}`,
        `${found([change.saved])}, ${focusNow()}`,
      );
    }
    for (const [how, fault, words] of [
      ["an ended sign-in (401)", 401, SIGNED_OUT],
      ["no right to see it (403)", 403, NO_RIGHT],
      ["no such Unit (404)", 404, NOT_FOUND],
    ] as const) {
      const server = await openPage();
      server.faults.unit = fault;
      await save(UPDATE);
      const state = `Update Unit saved, then a read with ${how}`;
      same(state, `${UPDATE.saved} ${words}`, found([UPDATE.saved, ...KINDS]));
      if (fault === 401)
        same(
          `${state} (the page)`,
          "stays",
          unitShown() ? "stays" : "the Unit is not on the page",
        );
      else {
        same(`${state} (Retry cannot help)`, "no Retry", retryNow());
        same(`${state} (the focus)`, ON_MESSAGE, focusOnMessage());
      }
    }

    // ---- the next change is refused and cancelled: the message of the change before it goes ----
    for (const cardWindow of CARD_WINDOWS) {
      const { server, state } = await savedNotRead(UPDATE);
      await refusedThenCancel(server, cardWindow, state);
      same(
        `${state}, then ${cardWindow.name} refused and cancelled`,
        `${NOT_AGAIN}; Retry`,
        `${found([UPDATE.saved, IS_SAVED, NOT_AGAIN])}; ${retryNow()}`,
      );

      const other = await openPage();
      other.unit = { ...other.unit, version: 3 };
      await save(UPDATE);
      const conflict =
        "Update Unit, someone else was first and the Unit is read";
      await refusedThenCancel(other, cardWindow, conflict);
      same(
        `${conflict}, then ${cardWindow.name} refused and cancelled`,
        "nothing; no Retry",
        `${warning()}; ${retryNow()}`,
      );
    }

    // ---- someone else changed the Unit first, so it is read again ----
    await saveConflict(UPDATE, true);
    await saveConflict(STATUS, false);
    await saveConflict(FOR_RENT, true);

    // ---- the Leases or the Reservations could not be loaded ----
    const occupied = unit("U101", { status: "OCCUPIED" });
    for (const [how, fault] of UNCLEAR.slice(0, 2)) {
      const server = await openPage({
        unit: occupied,
        leases: [lease()],
        faults: { unitLeases: fault },
      });
      const state = `Occupied, the Leases failed with ${how}`;
      same(
        state,
        `${LEASES_FAILED}; Retry`,
        `${found(LEASE_WORDS)}; ${retryNow()}`,
      );
      for (const [name, words] of [
        ["Availability", "The status of this Unit is Occupied."],
        ["Lease history", CARD_FAILED],
        ["Invoices for this Unit", CARD_FAILED],
      ] as const)
        same(`${state}, the card ${name}`, words, card(name));
      delete server.faults.unitLeases;
      if (!(await pressRetry())) continue;
      same(
        `${state}, then Retry works`,
        "nothing; no Retry; the card Current Lease",
        `${found(LEASE_WORDS)}; ${retryNow()}; ${card("Current Lease").includes("Sok Dara") ? "the card Current Lease" : "no card Current Lease"}`,
      );
    }

    const reserved = await openPage({
      unit: unit("U102", { status: "RESERVED" }),
      faults: { reservations: 500 },
    });
    let state = "Reserved, the Reservations failed";
    same(
      state,
      `${LEASES_FAILED}; Retry`,
      `${found(LEASE_WORDS)}; ${retryNow()}`,
    );
    same(
      `${state}, the card Availability`,
      "The status of this Unit is Reserved.",
      card("Availability"),
    );
    delete reserved.faults.reservations;
    if (await pressRetry())
      same(
        `${state}, then Retry works`,
        "nothing; no Retry; the card Reservation",
        `${found(LEASE_WORDS)}; ${retryNow()}; ${card("Reservation").includes("Lim Srey") ? "the card Reservation" : "no card Reservation"}`,
      );

    // ---- the Unit is read, and the Units list with the Reservations is still on its way ----
    const slow = await openPage({
      unit: unit("U102", { status: "RESERVED" }),
      faults: { reservations: 500 },
    });
    for (const works of [false, true]) {
      state = `Reserved, the Reservations failed, then Retry that ${works ? "works" : "fails too"}`;
      if (works) delete slow.faults.reservations;
      const listComes = holdReads(slow, "holdList");
      await pressRetry();
      same(
        `${state}, the Unit is read and the list is on its way`,
        `${READING}; no Retry`,
        `${warning()}; ${retryNow()}`,
      );
      await listComes();
      same(
        `${state}, and the list has answered`,
        works
          ? "nothing; no Retry; the card Reservation"
          : `${LEASES_FAILED}; Retry; no card Reservation`,
        `${warning()}; ${retryNow()}; ${reservationCard()}`,
      );
    }

    let listAnswers = () => Promise.resolve();
    await conflictOnU102("VACANT", "RESERVED", (server) => {
      listAnswers = holdReads(server, "holdList");
    });
    state = "Update Unit, someone else reserved the Unit first";
    same(
      `${state}, the Unit is read and the list is on its way`,
      `${OTHER_FIRST} ${READING}; no Retry; change buttons off`,
      `${warning()}; ${retryNow()}; ${changesNow()}`,
    );
    await listAnswers();
    same(
      `${state}, and the list has answered`,
      `${OTHER_FIRST} ${NEW_DETAILS}; no Retry; the card Reservation; Change status on`,
      `${warning()}; ${retryNow()}; ${reservationCard()}; Change status ${buttons("Change status").length === 1 ? "on" : "off"}`,
    );

    // ---- the whole list fails: the old Reservation stays, and the page says so ----
    const oldList = await conflictOnU102("RESERVED", "VACANT", (server) => {
      server.faults.units = "lost";
    });
    state = "Update Unit, someone else cancelled the Reservation first";
    same(
      `${state}, and the list could not be read`,
      `${OTHER_FIRST} ${NEW_DETAILS} ${LEASES_FAILED}; Retry; the card Reservation`,
      `${warning()}; ${retryNow()}; ${reservationCard()}`,
    );
    delete oldList.faults.units;
    if (await pressRetry())
      same(
        `${state}, the list could not be read, then Retry works`,
        `${OTHER_FIRST} ${NEW_DETAILS}; no Retry; no card Reservation`,
        `${warning()}; ${retryNow()}; ${reservationCard()}`,
      );

    const afterRetry = await openPage({
      unit: unit("U102", { status: "RESERVED" }),
      faults: { unitLeases: 500 },
    });
    delete afterRetry.faults.unitLeases;
    afterRetry.faults.units = 500;
    await pressRetry();
    state =
      "Reserved, the Leases failed, then Retry reads them but not the list";
    same(state, `${LEASES_FAILED}; Retry`, `${warning()}; ${retryNow()}`);
    delete afterRetry.faults.units;
    if (await pressRetry())
      same(
        `${state}, then Retry works`,
        "nothing; no Retry; the card Reservation",
        `${warning()}; ${retryNow()}; ${reservationCard()}`,
      );

    // A person who may not read Reservations misses nothing, so nothing is said about them.
    await conflictOnU102(
      "VACANT",
      "VACANT",
      (server) => {
        server.faults.units = "lost";
      },
      {
        faults: { reservations: 403 },
        rights: new Set(["units.read", "leases.read"]),
      },
    );
    same(
      "Update Unit, someone else was first, the list could not be read, and the person may not read Reservations",
      `${OTHER_FIRST} ${NEW_DETAILS}; no Retry`,
      `${warning()}; ${retryNow()}`,
    );

    await openPage({ faults: { unitLeases: 500 } });
    same(
      "Vacant, the Leases failed",
      `${VACANT} ${LEASES_FAILED}; Retry`,
      `${found(LEASE_WORDS)}; ${retryNow()}`,
    );

    // ---- every read works: "vacant" only on a Vacant Unit ----
    await openPage({
      unit: occupied,
      leases: [lease({ start_date: "2025-01-01", end_date: "2025-12-31" })],
    });
    state = "An Occupied Unit with a signed Lease past its End Date";
    same(
      state,
      "nothing; no Retry; The status of this Unit is Occupied.",
      `${found(LEASE_WORDS)}; ${retryNow()}; ${card("Availability")}`,
    );

    await openPage();
    same(
      "A Vacant Unit, every read works, one building",
      `${VACANT}; no Retry; No earlier Leases.; no building`,
      `${found(LEASE_WORDS)}; ${retryNow()}; ${card("Lease history")}; ${/building/i.test(card("Unit details")) ? "the building" : "no building"}`,
    );

    // ---- a person who may not read Leases: the words of today, and no Retry ----
    for (const status of ["OCCUPIED", "RESERVED"] as const) {
      await openPage({
        unit: unit("U101", { status }),
        faults: { unitLeases: 403, leases: 403, reservations: 403 },
        rights: new Set(["units.read"]),
      });
      same(
        `A person who may not read Leases, on a Unit that is ${status}`,
        `${NO_LEASE_RIGHT}; no Retry; ${NO_LEASE_RIGHT}; ${NO_LEASE_RIGHT}`,
        `${found(LEASE_WORDS)}; ${retryNow()}; ${card("Availability")}; ${card("Lease history")}`,
      );
    }
    await openPage({
      unit: occupied,
      faults: { unitLeases: 403, leases: 403, reservations: 403 },
      rights: new Set(["units.read", "invoices.read"]),
    });
    same(
      "A person who may read Invoices and may not read Leases, the card Invoices for this Unit",
      NO_LEASE_RIGHT,
      card("Invoices for this Unit"),
    );

    // ---- the Settings lists could not be loaded: their names are not loaded, not missing ----
    for (const [how, fault] of UNCLEAR) {
      const server = await openPage({ faults: { setup: fault } });
      state = `The Settings lists failed with ${how}`;
      listsAre(state, LISTS_FAILED, "Retry", NO_NAMES);
      if (fault !== "lost" || !(await pressRetry())) continue;
      listsAre(`${state}, Retry fails too`, LISTS_FAILED, "Retry", NO_NAMES);
      delete server.faults.setup;
      const listComes = holdReads(server, "holdList");
      await pressRetry();
      same(
        `${state}, while Retry reads them`,
        `${READING}; no Retry`,
        `${warning()}; ${retryNow()}`,
      );
      await listComes();
      listsAre(`${state}, then Retry works`, "nothing", "no Retry", NAMES);
      same(
        `${state}, then Retry works (the buttons and the focus)`,
        `change buttons on, ${FOCUS}`,
        `${changesNow()}, ${focusNow()}`,
      );
    }
    await openPage({ mayChange: false, faults: { setup: 500 } });
    listsAre(
      "The Settings lists failed, for a person who may not change Units",
      LISTS_FAILED_READER,
      "Retry",
      NO_NAMES,
    );
    await openPage({ faults: { setup: 500, unitLeases: 500 } });
    listsAre(
      "The Settings lists and the Leases failed",
      `${LISTS_FAILED} ${LEASES_FAILED}`,
      "Retry",
      NO_NAMES,
    );
    for (const faults of [{}, { setup: 500 }]) {
      await openPage({ unit: unit("U201", { view_item_id: null }), faults });
      same(
        `A Unit with no View, the Settings lists ${"setup" in faults ? "failed" : "are there"}`,
        "View Not recorded",
        viewNow(),
      );
    }

    // ---- they were loaded, and a later read fails: the old lists stay, and the page says so ----
    for (const [button, type, typed] of [
      [
        "Update Unit",
        UPDATE.fill,
        (dialog: HTMLElement) =>
          dialog.querySelector<HTMLTextAreaElement>("#unit-notes")?.value,
      ],
      [
        "Edit features",
        (dialog: HTMLElement) => {
          fireEvent.click(within(dialog).getByLabelText("One more Bedroom"));
        },
        (dialog: HTMLElement) => dialog.querySelector("output")?.textContent,
      ],
    ] as const) {
      const server = await openPage({ faults: { reservations: 500 } });
      delete server.faults.reservations;
      server.faults.setup = 500;
      const listComes = holdReads(server, "holdList");
      await pressRetry();
      await press(button);
      const opened = dialogNow();
      if (opened !== null) type(opened);
      const text = opened === null ? undefined : typed(opened);
      await listComes();
      const still = dialogNow();
      state = `A later read of the Settings lists failed while ${button} was open`;
      same(
        `${state} (the window and what was typed)`,
        `open, ${button === "Update Unit" ? UPDATE.shows : "2"}`,
        still === null
          ? `the window is gone, with ${text ?? "nothing"}`
          : `open, ${typed(still) ?? "nothing"}`,
      );
      if (still !== null) await pressCancel();
      listsAre(state, LISTS_OLD, "Retry", NAMES);
      same(`${state} (the buttons)`, "change buttons on", changesNow());
      delete server.faults.setup;
      if (await pressRetry())
        listsAre(`${state}, then Retry works`, "nothing", "no Retry", NAMES);
    }

    const renamed = await openPage();
    renamed.unit = {
      ...renamed.unit,
      version: 3,
      view_item_id: "VIEW-NEW",
      features: [
        { item_id: "UNIT_FEATURE-BEDROOM", count: 1 },
        { item_id: "UNIT_FEATURE-NEW", count: 2 },
      ],
    };
    renamed.faults.setup = 500;
    await save(UPDATE);
    state =
      "Update Unit, someone else was first with a new View and a new feature, and the Settings lists failed";
    listsAre(
      state,
      `${OTHER_FIRST} ${NEW_DETAILS} ${LISTS_OLD}`,
      "Retry",
      "View Name not loaded; features Bedroom ×1, Name not loaded ×2",
    );
    await press("Edit features");
    same(
      `${state}, the window Edit features`,
      "Bedroom, Name not loaded",
      [...document.querySelectorAll(".ui-feature-name")]
        .map((name) => name.textContent)
        .join(", ") || "no window",
    );

    // ---- another Property: the lists of the first one are not kept for it ----
    const moved = await openPage();
    moved.faults.setup = 500;
    await openProperty("property-2");
    state = "Another Property is opened, and its Settings lists failed";
    listsAre(state, LISTS_FAILED, "Retry", NO_NAMES);
    await goTo("#/units");
    const listWords =
      "The Settings lists could not be loaded, so Units cannot be added or changed now.";
    same(
      `${state}, the Units list`,
      `${listWords}; New Unit is not there; Unit Type STUDIO`,
      `${found([listWords])}; New Unit is ${buttons("New Unit").length === 0 ? "not " : ""}there; Unit Type ${rowOf("U201").textContent.includes("STUDIO") ? "STUDIO" : "of the first Property"}`,
    );

    // ---- the full History page has the same messages and Retry ----
    const history = "#/units/unit-U201?view=history";
    const signed = lease({ unit_id: "unit-U201", unit_number: "U201" });
    const missing = await openPage({
      address: history,
      leases: [signed],
      faults: { unitLeases: 500 },
    });
    historyIs("the Leases failed", LEASES_FAILED, "Retry");
    delete missing.faults.unitLeases;
    const unitComes = holdReads(missing);
    if (await press("Retry"))
      historyIs("while Retry reads the Leases", READING, "no Retry");
    await unitComes();
    if (buttons("Retry").length === 0 && missing.unitReads > 1) {
      historyIs("the Leases failed, then Retry works", "nothing", "no Retry");
      same(
        "The full History page, the Leases failed, then Retry works (the line of the Lease)",
        "Sok Dara moved in.",
        found(["Sok Dara moved in."]),
      );
    }

    const { server: after } = await savedNotRead(UPDATE);
    await goTo(history);
    state = "Update Unit saved, then a failed read";
    historyIs(state, `${IS_SAVED} ${NOT_AGAIN}`, "Retry");
    same(
      `The full History page, ${state} (the saved message)`,
      UPDATE.saved,
      found([UPDATE.saved]),
    );
    delete after.faults.unit;
    if (await press("Retry")) {
      historyIs(`${state}, then Retry works`, "nothing", "no Retry");
      same(
        `The full History page, ${state}, then Retry works (the focus)`,
        FOCUS,
        focusNow(),
      );
    }

    // It uses no Settings list, so it says nothing about them.
    await openPage({ address: history, faults: { setup: 500 } });
    historyIs("the Settings lists failed", "nothing", "no Retry");
    await openPage({
      address: history,
      faults: { setup: 500, unitLeases: 500 },
    });
    historyIs(
      "the Settings lists and the Leases failed",
      LEASES_FAILED,
      "Retry",
    );
    nothingIsWrong();
  });

  it("TEST-FE-3021 (UX-45) a save of a Unit with no clear answer says that it is not known, and a saved change stays in the Units list", async () => {
    // ---- no clear answer: the change may be saved ----
    for (const change of [UPDATE, STATUS])
      for (const [how, fault] of UNCLEAR) {
        const server = await openPage({ faults: { save: fault } });
        await save(change);
        const state = `${change.label} after ${how}`;
        windowIs(state, `${NOT_CLEAR} ${PRESS_CANCEL}`, "off");
        if (change === UPDATE && fault === "lost")
          await closeUnclear(server, state, change, "Cancel", true);
        if (change === STATUS && fault === 500)
          await closeUnclear(server, state, change, "Escape", false);
      }

    // ---- New Unit has no page of the Unit to go back to, so its last sentence is another one ----
    const newUnit = async (fault: Fault) => {
      const server = await openPage({
        address: "#/units",
        faults: { create: fault },
      });
      await press("New Unit");
      const dialog = dialogNow();
      if (dialog === null) throw new Error("no New Unit window");
      for (const [label, value] of [
        [/^Unit number/, "U203"],
        [/^Floor/, "FLOOR-F002"],
      ] as const)
        fireEvent.change(within(dialog).getByLabelText(label), {
          target: { value },
        });
      await press("Save", dialog);
      return server;
    };
    for (const [how, fault] of UNCLEAR) {
      const server = await newUnit(fault);
      windowIs(`New Unit after ${how}`, `${NOT_CLEAR} ${CHECK_LIST}`, "off");
      const before = server.listReads;
      await pressCancel();
      same(
        `New Unit after ${how}, then Cancel`,
        "the window is closed; new reads of the list: 1",
        `${windowSays()}; new reads of the list: ${String(server.listReads - before)}`,
      );
    }

    // ---- the two endings are not mixed up ----
    const ending = () =>
      [PRESS_CANCEL, CHECK_LIST]
        .filter((words) => windowSays().includes(words))
        .join(" ") || "neither ending";
    for (const change of [UPDATE, STATUS]) {
      await openPage({ faults: { save: "lost" } });
      await save(change);
      same(`The ending in ${change.label}`, PRESS_CANCEL, ending());
    }
    await newUnit("lost");
    same("The ending in New Unit", CHECK_LIST, ending());

    // ---- a refused change was not saved, and the window still says so ----
    const refused = [
      ["no such Unit (404)", 404, NOT_SAVED],
      ["refused details (422)", 422, CHECK_DETAILS],
      ["no right to do it (403)", 403, "The change was not saved"],
      ["an ended sign-in (401)", 401, "The change was not saved"],
    ] as const;
    const refusal = (state: string, words: string) => {
      const said = windowSays();
      same(
        state,
        `${words}; Save on`,
        `${said.startsWith(words) && !said.includes(NOT_CLEAR) ? words : said}; ${saveNow()}`,
      );
    };
    for (const [how, fault, words] of refused) {
      await newUnit(fault);
      refusal(`New Unit after ${how}`, words);
      for (const change of [UPDATE, STATUS]) {
        const server = await openPage({ faults: { save: fault } });
        await save(change);
        const state = `${change.label} after ${how}`;
        refusal(state, words);
        if (fault !== 404) continue;
        await pressCancel();
        pageIs(`${state}, then Cancel`, "nothing", "no Retry", "on");
        same(`${state}, then Cancel (reads)`, "1", String(server.unitReads));
      }
    }
    for (const change of [UPDATE, STATUS]) {
      const server = await openPage();
      cookie("");
      await save(change);
      cookie("__Host-prm_csrf=made-up-token");
      same(
        `${change.label} that the app could not send`,
        `${NOT_SAVED}; Save on; sent 0 times`,
        `${windowSays()}; ${saveNow()}; sent ${String(server.writes.length)} times`,
      );
    }

    // ---- Update Unit sends For rent first, then the other changes ----
    const both: ChangeWindow = {
      ...UPDATE,
      fill: (dialog) => {
        UPDATE.fill(dialog);
        FOR_RENT.fill(dialog);
      },
    };
    let server = await openPage({ faults: { save: "lost" } });
    await save(both);
    let state = "Update Unit, For rent saved, no clear answer for the rest";
    windowIs(state, `${HALF_UNKNOWN} ${PRESS_CANCEL}`, "off");
    await pressCancel();
    same(
      `${state}, then Cancel`,
      `${HALF_UNKNOWN} ${AS_IT_IS}; ${FOR_RENT.shows}; 2 reads of the Unit`,
      `${warning()}; ${found([FOR_RENT.shows])}; ${String(server.unitReads)} reads of the Unit`,
    );

    server = await openPage({ faults: { forRent: "lost" } });
    await save(both);
    state = "Update Unit, For rent itself gets no clear answer";
    windowIs(state, `${NOT_CLEAR} ${PRESS_CANCEL}`, "off");
    same(
      `${state} (what was sent)`,
      "For rent with version 2",
      server.writes.join(", "),
    );

    for (const [fault, why] of [
      [404, ""],
      [422, ` ${CHECK_DETAILS}`],
    ] as const)
      for (const then of ["Save", "Cancel"] as const) {
        server = await openPage({ faults: { save: fault } });
        await save(both);
        state = `Update Unit, For rent saved, the rest refused (${String(fault)})`;
        if (then === "Save") windowIs(state, `${HALF_REFUSED}${why}`, "on");
        delete server.faults.save;
        await press(then, dialogNow() ?? undefined);
        if (then === "Save")
          same(
            `${state}, then Save again`,
            `${UPDATE.saved} Sent: For rent with version 2, the details with version 3, the details with version 3`,
            `${found([UPDATE.saved, OTHER_FIRST])} Sent: ${server.writes.join(", ")}`,
          );
        else
          same(
            `${state}, then Cancel`,
            `${HALF_REFUSED} ${AS_IT_IS}; ${FOR_RENT.shows}; 2 reads of the Unit`,
            `${warning()}; ${found([FOR_RENT.shows])}; ${String(server.unitReads)} reads of the Unit`,
          );
      }

    // ---- For rent is saved, and then someone else is first ----
    for (const readFails of [true, false]) {
      server = await openPage({ faults: { save: 412 } });
      const unitComes = holdReads(server);
      await save(both);
      server.unit = { ...server.unit, version: server.unit.version + 1 };
      state = "Update Unit, For rent saved, then someone else was first";
      const pageSays = (when: string, words: string, changes: "on" | "off") => {
        same(
          `${state}, ${when}${readFails ? " (a read that fails)" : ""}`,
          `${words}; change buttons ${changes}`,
          `${warning()}; ${retryNow()}; ${changesNow()}`,
        );
      };
      pageSays(
        "while the Unit is read again",
        `${HALF_REFUSED} ${READING}; no Retry`,
        "off",
      );
      if (readFails) server.faults.unit = "lost";
      await unitComes();
      if (readFails) {
        pageSays(
          "and the read fails",
          `${HALF_REFUSED} ${NOT_AGAIN}; Retry`,
          "off",
        );
        delete server.faults.unit;
        if (!(await pressRetry())) continue;
      }
      pageSays(
        `and the Unit is read${readFails ? " by Retry" : ""}`,
        `${HALF_REFUSED} ${OTHER_FIRST} ${NEW_DETAILS}; no Retry`,
        "on",
      );
    }

    // ---- R2-02, a saved change stays in the Units list: this whole block can be taken out, with
    // the words "and a saved change stays in the Units list" of the title; nothing else uses it ----
    {
      /** Where the Units list has the Unit, and with which status. */
      const inList = async () => {
        await goTo("#/units");
        const row = [...document.querySelectorAll("a.ui-no")]
          .find((link) => link.textContent === "U201")
          ?.closest("tr");
        if (row == null) return "not in the list";
        return row.closest(".ui-unitlist") === null
          ? "under Units not for rent"
          : `for rent, ${row.querySelector(".pc-end")?.textContent ?? "no status"}`;
      };
      for (const [change, wanted] of [
        [STATUS, "for rent, Cleaning"],
        [FOR_RENT, "under Units not for rent"],
      ] as const) {
        const late = await openPage({ faults: { reservations: 500 } });
        delete late.faults.reservations;
        const listComes = holdReads(late, "holdList");
        await pressRetry();
        await save(change);
        const when = `${change.label} saved while the Units list is read, in the list`;
        same(`${when} before it has answered`, wanted, await inList());
        await listComes();
        same(`${when} after it has answered`, wanted, await inList());
      }

      await openPage({ unit: unit("U201", { for_rent: false }) });
      await save({
        ...FOR_RENT,
        fill: (dialog) => {
          fireEvent.click(within(dialog).getByLabelText("Yes"));
        },
      });
      same(
        "A Unit not for rent is set to For rent, in the list",
        "for rent, Vacant",
        await inList(),
      );

      // Only the newer one stays: a later change of another person comes into the list.
      const other = await openPage();
      await save(STATUS);
      other.unit = { ...other.unit, version: 4, status: "OUT_OF_SERVICE" };
      await save(UPDATE);
      same(
        "Change status saved, then a newer change of someone else, in the list",
        "for rent, Out of service",
        await inList(),
      );

      // The made-up second Property has a Unit with the same id and an older version.
      const first = await openPage();
      await save(STATUS);
      first.unit = { ...first.unit, version: 1, status: "OUT_OF_SERVICE" };
      await openProperty("property-2");
      same(
        "Change status saved, then another Property is opened, in its list",
        "for rent, Out of service",
        await inList(),
      );
    }
    nothingIsWrong();
  });

  // ---- New Unit: the Unit first, then each thing that was chosen, one after the other ----

  /** What New Unit sends after the Unit, in this order. */
  const STEPS = ["building", "forRent", "terms"] as const;
  type Step = (typeof STEPS)[number];
  /** What the window calls each of them, and what the list of the sent changes calls it. */
  const SAID: Record<Step, string> = {
    building: "the building you chose",
    forRent: "Not for rent",
    terms: "Rent and Services",
  };
  const SENT: Record<Step, string> = {
    building: "the building",
    forRent: "For rent",
    terms: "Rent and Services",
  };
  /** Unexpected: the server saves the change, but `fetch` gives the client no answer at all, so the
   * client stops on a TypeError. That is none of the errors that the clients name. */
  type StepFault = Fault | "unexpected";

  const FIRST = place("building-1", "Building One");
  const SECOND = place("building-2", "Building Two");
  const CHECK_PAGE =
    "Check the page of the Unit, and set there what is missing.";

  interface NewUnit extends Partial<Record<Step, StepFault>> {
    create?: StepFault;
    /** What is chosen besides the number and the floor; all three when it is left out. */
    chosen?: readonly Step[];
    buildings?: Building[];
    rights?: ReadonlySet<string>;
    /** The sign-in token is gone after the Unit is saved, so the app cannot send the next step. */
    tokenGone?: boolean;
    /** The first save is lost on its way, so the server makes no Unit. */
    neverArrived?: boolean;
    /** The page beside the Building switch of the side menu, with this building chosen; "" is All. */
    menu?: string;
    /** The real client reads the Services, and gets this fault; the made-up client when left out. */
    services?: Fault;
  }

  /** What the server says about the Services. */
  const SERVICES = {
    services: [
      ["svc-parking", "Parking"],
      ["svc-wifi", "Wi-Fi"],
    ].map(([id, name]) => ({
      service_id: id,
      service_code: id,
      name_en: name,
      name_km: null,
      service_type_id: null,
      version: 1,
      rate_today_usd_cents: 1000,
      next_rate: null,
      rates: [],
      approval_periods: [],
      leases_using: 0,
    })),
    service_types: [],
    today: "2026-12-28",
    can_manage: true,
  };

  /** A device of its own: Node on some computers has no storage that works in a test. */
  function ownDevice() {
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
  }

  /** Chooses a building in the side menu; "" is All buildings. */
  async function chooseBuilding(id: string) {
    const box = document.querySelector(".shell-building select");
    if (box === null) throw new Error("no Building switch in the menu");
    fireEvent.change(box, { target: { value: id } });
    await settled();
  }

  /** The made-up server with a second Unit in the list, and with the new Unit U203 when it is made.
   * A new Unit has version 1 and is in the first building; each saved step makes it one higher. */
  function newUnitServer(start: NewUnit) {
    const { server, answer: other, good, failed } = madeUpServer({});
    let made: UnitResource | null = null;
    const unclear = (fault: StepFault) =>
      fault === "unexpected"
        ? Promise.resolve(undefined as unknown as Response)
        : failed(fault);
    const step = (
      name: Step,
      init: RequestInit,
      change: Partial<UnitResource>,
    ) => {
      const version =
        new Headers(init.headers).get("If-Match")?.replaceAll('"', "") ?? "";
      server.writes.push(`${SENT[name]} with version ${version}`);
      const fault = start[name];
      if (typeof fault === "number" && fault < 500) return failed(fault);
      if (made === null || version !== String(made.version)) return failed(412);
      made = { ...made, ...change, version: made.version + 1 };
      return fault === undefined ? good(made) : unclear(fault);
    };
    const answer: typeof fetch = async (input, init = {}) => {
      if (typeof input !== "string") return other(input, init);
      const sent = (
        typeof init.body === "string" ? JSON.parse(init.body) : {}
      ) as Record<string, unknown>;
      const { pathname } = new URL(input, "http://made-up.test");
      switch (`${init.method ?? "GET"} ${pathname}`) {
        case "POST /properties/property-1/units":
          server.writes.push("a new Unit");
          if (server.holdCreate !== null) await server.holdCreate;
          if (typeof start.create === "number" && start.create < 500)
            return failed(start.create);
          if (start.neverArrived === true) return failed("lost");
          made = unit("U203", {
            building_id: "building-1",
            floor: "2",
            floor_item_id: "FLOOR-F002",
            version: 1,
          });
          if (start.tokenGone === true) cookie("");
          return start.create === undefined
            ? good(made)
            : unclear(start.create);
        case "POST /units/unit-U203/building":
          return step("building", init, {
            building_id: String(sent.building_id),
          });
        case "PUT /units/unit-U203/for-rent":
          return step("forRent", init, { for_rent: sent.for_rent === true });
        case "PUT /units/unit-U203/rent-terms":
          return step("terms", init, sent);
        case "GET /units/unit-U203":
          server.unitReads += 1;
          if (server.hold !== null) await server.hold;
          if (server.faults.unit !== undefined)
            return failed(server.faults.unit);
          return made === null ? failed(404) : good(made);
        case "GET /units/unit-U203/timeline":
          server.historyReads += 1;
          return server.faults.timeline === undefined
            ? good({ items: [], next_cursor: null })
            : failed(server.faults.timeline);
        case "GET /api/v1/properties/property-1/service-settings":
          server.serviceReads += 1;
          if (server.holdServices !== null) await server.holdServices;
          return server.faults.services === undefined
            ? good(SERVICES)
            : failed(server.faults.services);
        case "GET /properties/property-1/buildings":
          return good({
            items: start.buildings ?? [FIRST, SECOND],
            can_manage: true,
          });
        case "GET /properties/property-1/units": {
          server.listReads += 1;
          // The list is as it was when it was asked for, also when it comes late.
          const items = [server.unit, unit("U301"), ...(made ? [made] : [])];
          if (server.holdList !== null) await server.holdList;
          return server.faults.units === undefined
            ? good({ items, next_cursor: null, can_manage: true })
            : failed(server.faults.units);
        }
        default:
          return other(input, init);
      }
    };
    /** The new Unit as the server has it. */
    const onServer = () =>
      made === null
        ? "no Unit"
        : `${made.building_id ?? "no building"}, ${made.for_rent === false ? "not for rent" : "for rent"}, Rent ${String(made.default_monthly_rent_usd_cents ?? "not set")}, Services ${(made.required_service_ids ?? []).join(", ") || "none"}`;
    return { server, answer, onServer };
  }

  /** Opens New Unit on a made-up server and types U203, the floor and what is chosen. */
  async function openNewUnit(start: NewUnit) {
    cleanup();
    cookie("__Host-prm_csrf=made-up-token");
    const { server, answer, onServer } = newUnitServer(start);
    vi.stubGlobal("fetch", answer);
    ownDevice();
    if (start.services !== undefined) server.faults.services = start.services;
    window.location.hash = "#/units";
    const options: ShowOptions = {
      buildings: realBuildingApi,
      capabilities: start.rights ?? null,
      invoices: invoiceApi([]),
      leases: realLeaseApi,
      reservations: realReservationApi,
      services: start.services === undefined ? servicesApi() : realServicesApi,
      utilities: utilityApi(),
    };
    const tree = (active: boolean, propertyId: string) => {
      const page = unitsPage(realUnitApi, options, propertyId, active);
      return start.menu === undefined ? (
        page
      ) : (
        <BuildingChoiceProvider
          buildingApi={realBuildingApi}
          propertyId={propertyId}
          refreshKey="units"
          unitApi={realUnitApi}
        >
          <BuildingSwitch language="en" />
          {page}
        </BuildingChoiceProvider>
      );
    };
    let view = render(tree(true, "property-1"));
    await settled();
    /** The same page again, as the app draws it: hidden when it is not the open one. */
    const draw = async (active: boolean, propertyId = "property-1") => {
      view.rerender(tree(active, propertyId));
      await settled();
    };
    const app = {
      draw,
      /** Opens another page of the app; this page stays there, hidden. */
      away: async () => {
        await goTo("#/leases");
        await draw(false);
      },
      back: async (address: string) => {
        await goTo(address);
        await draw(true);
      },
      /** The app starts new at the same address. */
      reload: async () => {
        view.unmount();
        view = render(tree(true, "property-1"));
        await settled();
      },
    };
    if (start.menu !== undefined && start.menu !== "")
      await chooseBuilding(start.menu);
    await press("New Unit");
    const dialog = dialogNow();
    if (dialog === null) throw new Error("no New Unit window");
    const inWindow = within(dialog);
    const type = (label: string | RegExp, value: string) => {
      fireEvent.change(inWindow.getByLabelText(label), { target: { value } });
    };
    type(/^Unit number/, "U203");
    type(/^Floor/, "FLOOR-F002");
    const chosen = start.chosen ?? STEPS;
    if (chosen.includes("building")) type("Building", "building-2");
    if (chosen.includes("forRent"))
      fireEvent.click(inWindow.getByLabelText("Not for rent"));
    if (chosen.includes("terms")) {
      type("Default Rent per month", "350");
      fireEvent.click(inWindow.getByLabelText("Parking"));
    }
    return { ...app, server, onServer, save: () => press("Save", dialog) };
  }
  type NewUnitApp = Awaited<ReturnType<typeof openNewUnit>>;

  async function saveNewUnit(start: NewUnit) {
    const opened = await openNewUnit(start);
    await opened.save();
    return opened;
  }

  const LATE_CHANGE = "What you change in this window now is not sent.";
  /** The grey line of New Unit about what is typed after a part is saved. */
  function lateChangeSaid(state: string, wanted: string) {
    const lines = [
      ...(dialogNow()?.querySelectorAll("p.ui-small.ui-muted") ?? []),
    ]
      .map((line) => line.textContent)
      .filter((words) => words === LATE_CHANGE);
    same(`${state} (the grey line)`, wanted, lines.join(" ") || "no grey line");
  }

  /** The words of the window, and its button: Save, or OK when the Unit is saved. The grey line is
   * there only with OK. */
  function newUnitSays(
    state: string,
    words: string,
    button: "Save on" | "Save off" | "OK",
  ) {
    const dialog = dialogNow();
    const ok = dialog !== null && buttons("OK", dialog).length === 1;
    same(
      `${state} (the words)`,
      `${words}; ${button}`,
      `${windowSays()}; ${ok ? "OK" : saveNow()}`,
    );
    lateChangeSaid(state, button === "OK" ? LATE_CHANGE : "no grey line");
  }

  /** What must be sent when these words are true: everything that they do not call not sent. Only a
   * saved step makes the version one higher. */
  function sentFor(words: string): string {
    const sentences = words.split(". ");
    const has = (start: string, step: Step) =>
      sentences.some(
        (sentence) =>
          sentence.startsWith(start) && sentence.includes(SAID[step]),
      );
    let version = 1;
    const sent = ["a new Unit"];
    for (const step of STEPS) {
      if (!words.includes(SAID[step]) || has("Not sent:", step)) continue;
      sent.push(`${SENT[step]} with version ${String(version)}`);
      if (has("Saved:", step)) version += 1;
    }
    return sent.join(", ");
  }

  /** Presses Save when the Unit is saved and a later step is not, or that is not known. */
  async function savedInPart(state: string, start: NewUnit, words: string) {
    const opened = await saveNewUnit(start);
    newUnitSays(state, `${words} ${CHECK_PAGE}`, "OK");
    same(
      `${state} (what was sent)`,
      sentFor(words),
      opened.server.writes.join(", "),
    );
    return opened;
  }

  async function closeWindow(how: "Cancel" | "Escape") {
    if (how === "Cancel") await pressCancel();
    else {
      fireEvent.keyDown(document, { key: "Escape" });
      await settled();
    }
  }

  /** The Units of the two lists, in their order. */
  function listNow(): string {
    const numbers = (forRent: boolean) =>
      [...document.querySelectorAll("a.ui-no")]
        .filter((link) => (link.closest(".ui-unitlist") !== null) === forRent)
        .map((link) => link.textContent)
        .join(", ") || "none";
    return `for rent ${numbers(true)}; not for rent ${numbers(false)}`;
  }
  const FOR_RENT_NOW = "for rent U201, U203, U301; not for rent none";
  const NOT_FOR_RENT_NOW = "for rent U201, U301; not for rent U203";

  const NOT_SENT = "Not sent: Not for rent, Rent and Services.";
  /** Who chooses no building, so none is named. */
  const NO_CHOICE: [string, NewUnit][] = [
    ["One building", { buildings: [FIRST] }],
    [
      "Several buildings, without Settings access",
      { rights: new Set(["units.read", "utility.read"]) },
    ],
    ["Several buildings, and the first one stays chosen", {}],
  ];

  it("TEST-FE-3023 (UX-45) New Unit names what is saved, not saved, not known and not sent, says after a part is saved that a later change in the window is not sent, and a saved Unit is in the right list at once", async () => {
    // ---- 1 and 2: no clear answer to the Unit itself, then Cancel or Escape ----
    const unclearCreate: readonly (readonly [string, StepFault])[] = [
      ...UNCLEAR,
      ["an error that the Unit client does not name", "unexpected"],
    ];
    for (const [index, [how, fault]] of unclearCreate.entries()) {
      const { server } = await saveNewUnit({ create: fault });
      const state = `The Unit itself gets ${how}`;
      newUnitSays(
        state,
        `${NOT_CLEAR} ${CHECK_LIST} Not sent: the building you chose, Not for rent, Rent and Services.`,
        "Save off",
      );
      same(`${state} (what was sent)`, "a new Unit", server.writes.join(", "));
      const before = server.listReads;
      const close = index === 1 ? "Escape" : "Cancel";
      await closeWindow(close);
      same(
        `${state}, then ${close}`,
        `the window is closed; new reads of the list: 1; ${FOR_RENT_NOW}`,
        `${windowSays()}; new reads of the list: ${String(server.listReads - before)}; ${listNow()}`,
      );
    }
    await saveNewUnit({ create: "lost", chosen: ["forRent"] });
    newUnitSays(
      "The Unit itself gets a lost connection, and only Not for rent was chosen",
      `${NOT_CLEAR} ${CHECK_LIST} Not sent: Not for rent.`,
      "Save off",
    );
    // The Unit client itself says that nothing was saved: the words and the button stay as they are.
    for (const [how, fault, sent] of [
      ["is refused (404)", 404, "a new Unit"],
      ["could not be sent, without a sign-in token", undefined, ""],
    ] as const) {
      const { server, save: pressSave } = await openNewUnit({ create: fault });
      if (fault === undefined) cookie("");
      lateChangeSaid("Before the first press of Save", "no grey line");
      await pressSave();
      const state = `The Unit itself ${how}`;
      newUnitSays(state, NOT_SAVED, "Save on");
      same(`${state} (what was sent)`, sent, server.writes.join(", "));
    }

    // ---- 3 to 6: every mix of the three steps that is not all saved. A refused step does not stop
    // the next one; a step with no clear answer does ----
    const saved = undefined;
    for (const [state, building, forRent, terms, words] of [
      [
        "The move gets no clear answer (a lost connection)",
        "lost",
        saved,
        saved,
        "Saved: Unit U203. Not known if saved: the building you chose. Not sent: Not for rent, Rent and Services.",
      ],
      [
        "For rent gets no clear answer (a lost connection)",
        saved,
        "lost",
        saved,
        "Saved: Unit U203, the building you chose. Not known if saved: Not for rent. Not sent: Rent and Services.",
      ],
      [
        "The move is refused (409), and For rent gets no clear answer (500)",
        409,
        500,
        saved,
        "Saved: Unit U203. Not saved: the building you chose (the Unit is in Building One). Not known if saved: Not for rent. Not sent: Rent and Services.",
      ],
      [
        "Rent and Services are refused (422)",
        saved,
        saved,
        422,
        "Saved: Unit U203, the building you chose, Not for rent. Not saved: Rent and Services.",
      ],
      [
        "Rent and Services get no clear answer (a lost connection)",
        saved,
        saved,
        "lost",
        "Saved: Unit U203, the building you chose, Not for rent. Not known if saved: Rent and Services.",
      ],
      [
        "For rent is refused (409)",
        saved,
        409,
        saved,
        "Saved: Unit U203, the building you chose, Rent and Services. Not saved: Not for rent.",
      ],
      [
        "Someone else changed the Unit after the move (412)",
        saved,
        412,
        412,
        "Saved: Unit U203, the building you chose. Not saved: Not for rent, Rent and Services.",
      ],
      [
        "For rent is refused (422), and Rent and Services get no clear answer (500)",
        saved,
        422,
        500,
        "Saved: Unit U203, the building you chose. Not saved: Not for rent. Not known if saved: Rent and Services.",
      ],
      [
        "The move is refused (409)",
        409,
        saved,
        saved,
        "Saved: Unit U203, Not for rent, Rent and Services. Not saved: the building you chose (the Unit is in Building One).",
      ],
      [
        "The move is refused (403)",
        403,
        saved,
        saved,
        "Saved: Unit U203, Not for rent, Rent and Services. Not saved: the building you chose (the Unit is in Building One).",
      ],
      [
        "The move (422) and Rent and Services (404) are refused",
        422,
        saved,
        404,
        "Saved: Unit U203, Not for rent. Not saved: the building you chose (the Unit is in Building One), Rent and Services.",
      ],
      [
        "The move is refused (409), and Rent and Services get no clear answer (an answer that cannot be read)",
        409,
        saved,
        "unreadable",
        "Saved: Unit U203, Not for rent. Not saved: the building you chose (the Unit is in Building One). Not known if saved: Rent and Services.",
      ],
      [
        "The move (409) and For rent (404) are refused",
        409,
        404,
        saved,
        "Saved: Unit U203, Rent and Services. Not saved: the building you chose (the Unit is in Building One), Not for rent.",
      ],
      [
        "The sign-in ended after the Unit was saved (401)",
        401,
        401,
        401,
        "Saved: Unit U203. Not saved: the building you chose (the Unit is in Building One), Not for rent, Rent and Services.",
      ],
      [
        "Someone else changed the Unit first (412)",
        412,
        412,
        412,
        "Saved: Unit U203. Not saved: the building you chose (the Unit is in Building One), Not for rent, Rent and Services.",
      ],
      [
        "The move and For rent are refused (409), and Rent and Services get no clear answer (a lost connection)",
        409,
        409,
        "lost",
        "Saved: Unit U203. Not saved: the building you chose (the Unit is in Building One), Not for rent. Not known if saved: Rent and Services.",
      ],
    ] as const)
      await savedInPart(state, { building, forRent, terms }, words);

    // The other ways to get no clear answer. The building client does not tell a 404 from a lost
    // answer. An error that the clients do not name is never called not saved.
    for (const [step, faults, words] of [
      [
        "building",
        [500, "unreadable", 404, "unexpected"],
        "Saved: Unit U203. Not known if saved: the building you chose. Not sent: Not for rent, Rent and Services.",
      ],
      [
        "forRent",
        ["unreadable", "unexpected"],
        "Saved: Unit U203, the building you chose. Not known if saved: Not for rent. Not sent: Rent and Services.",
      ],
      [
        "terms",
        ["unexpected"],
        "Saved: Unit U203, the building you chose, Not for rent. Not known if saved: Rent and Services.",
      ],
    ] as const)
      for (const fault of faults)
        await savedInPart(
          `After the Unit, ${SENT[step]} gets this answer: ${String(fault)}`,
          { [step]: fault },
          words,
        );
    const { server: unsent } = await saveNewUnit({
      chosen: ["forRent", "terms"],
      tokenGone: true,
    });
    const gone = "After the Unit, the app has no sign-in token for For rent";
    newUnitSays(
      gone,
      `Saved: Unit U203. Not known if saved: Not for rent. Not sent: Rent and Services. ${CHECK_PAGE}`,
      "OK",
    );
    same(`${gone} (what was sent)`, "a new Unit", unsent.writes.join(", "));

    // What was typed is on the server after a refused move, and OK opens the page of the Unit.
    const refused = await saveNewUnit({ building: 409 });
    same(
      "The move is refused (409), the Unit on the server",
      "building-1, not for rent, Rent 35000, Services svc-parking",
      refused.onServer(),
    );
    const open = dialogNow();
    if (open !== null)
      fireEvent.change(within(open).getByLabelText("Default Rent per month"), {
        target: { value: "999" },
      });
    await press("OK", open ?? undefined);
    same(
      "The move is refused (409), then another Rent is typed, then OK (the Unit on the server)",
      "building-1, not for rent, Rent 35000, Services svc-parking",
      refused.onServer(),
    );
    same(
      "The move is refused (409), then OK",
      "#/units/unit-U203, the window is closed, new Units: 1",
      `${window.location.hash}, ${windowSays()}, new Units: ${String(refused.server.writes.filter((name) => name === "a new Unit").length)}`,
    );

    // ---- 7: everything is saved ----
    const whole = await saveNewUnit({});
    same(
      "Everything is saved (what was sent)",
      "a new Unit, the building with version 1, For rent with version 2, Rent and Services with version 3",
      whole.server.writes.join(", "),
    );
    same(
      "Everything is saved (the window, the page and the Unit on the server)",
      "the window is closed; #/units/unit-U203; nothing; building-2, not for rent, Rent 35000, Services svc-parking",
      `${windowSays()}; ${window.location.hash}; ${found([CHECK_PAGE])}; ${whole.onServer()}`,
    );

    // ---- 8: saved in part, then the window is closed: the Unit is in the list at once ----
    for (const [what, start, close, atOnce, afterRead] of [
      [
        "Rent and Services are refused",
        { terms: 422, chosen: ["terms"] },
        "Cancel",
        FOR_RENT_NOW,
        FOR_RENT_NOW,
      ],
      [
        "Rent and Services are refused after Not for rent",
        { terms: 422 },
        "Escape",
        NOT_FOR_RENT_NOW,
        NOT_FOR_RENT_NOW,
      ],
      [
        // The server saved it, so the read moves the Unit to the other list.
        "For rent gets no clear answer",
        { forRent: "lost" },
        "Cancel",
        FOR_RENT_NOW,
        NOT_FOR_RENT_NOW,
      ],
    ] as const)
      for (const readFails of [false, true]) {
        const { server } = await saveNewUnit(start);
        const listComes = holdReads(server, "holdList");
        const before = server.listReads;
        await closeWindow(close);
        const state = `${what}, then ${close}`;
        same(
          `${state}, before the list is read again`,
          `the window is closed; new reads of the list: 1; ${atOnce}`,
          `${windowSays()}; new reads of the list: ${String(server.listReads - before)}; ${listNow()}`,
        );
        if (readFails) server.faults.units = "lost";
        await listComes();
        same(
          `${state}, and the read of the list ${readFails ? "fails" : "works"}`,
          readFails ? atOnce : afterRead,
          listNow(),
        );
      }

    // ---- 9: everything is saved: the Unit is in the right list, once, before the read answers ----
    for (const [what, chosen, wanted] of [
      ["Not for rent", ["forRent"], NOT_FOR_RENT_NOW],
      ["for rent", [], FOR_RENT_NOW],
    ] as const)
      for (const readFails of [false, true]) {
        const { server, save: pressSave } = await openNewUnit({ chosen });
        const listComes = holdReads(server, "holdList");
        await pressSave();
        await goTo("#/units");
        const state = `A new Unit ${what} is saved`;
        same(`${state}, before the list is read again`, wanted, listNow());
        if (readFails) server.faults.units = "lost";
        await listComes();
        same(
          `${state}, and the read of the list ${readFails ? "fails" : "works"}`,
          wanted,
          listNow(),
        );
      }

    // ---- 10: the person chose no building, so none is named ----
    for (const [who, start] of NO_CHOICE) {
      const two: NewUnit = { ...start, chosen: ["forRent", "terms"] };
      await savedInPart(
        `${who}, For rent is refused (409)`,
        { ...two, forRent: 409 },
        "Saved: Unit U203, Rent and Services. Not saved: Not for rent.",
      );
      await savedInPart(
        `${who}, For rent gets no clear answer`,
        { ...two, forRent: "lost" },
        "Saved: Unit U203. Not known if saved: Not for rent. Not sent: Rent and Services.",
      );
      await saveNewUnit({ ...two, create: "lost" });
      newUnitSays(
        `${who}, the Unit itself gets no clear answer`,
        `${NOT_CLEAR} ${CHECK_LIST} ${NOT_SENT}`,
        "Save off",
      );
    }
    nothingIsWrong();
  });

  // ---- After New Unit: the message over the list, or on the page of the new Unit ----

  const UNSURE = "It is not known if Unit U203 was saved.";
  const LIST_READING = "The list of Units is read again…";
  const LIST_FAILED =
    "The list of Units could not be loaded again, so it may be old. Press Retry.";
  const THERE =
    "There is a Unit with this number now. You or someone else made it, so open it and check it.";
  const NOT_THERE =
    "There is no Unit with this number now. You can add it again. If the number is already used, also by a parking space, it is refused.";
  const ADDED = "Unit U203 added as Vacant.";
  const OPEN = "link Open Unit U203";
  const RETRY = "button Retry";

  /** The green and yellow messages of the page itself, not those in a card or in a window. */
  const messages = () =>
    [
      ...document.querySelectorAll<HTMLElement>(
        ".ui-notice.ok, .ui-notice.warn",
      ),
    ].filter((box) => box.closest('.ui-card, [role="dialog"]') === null);

  /** One message: its colour, its words, and its links and buttons. */
  const message = (
    colour: "green" | "yellow",
    words: string,
    controls: string[] = [],
  ) => `${colour}: ${words}; ${controls.join(", ") || "no button"}`;

  /** The messages on the screen, in the order a person reads them. */
  const messageNow = () =>
    messages()
      .map((box) =>
        message(
          box.matches(".ok") ? "green" : "yellow",
          [...box.querySelectorAll("p")]
            .map((words) => words.textContent)
            .join(" "),
          [...box.querySelectorAll("a, button")].map(
            (control) =>
              `${control.matches("a") ? "link" : "button"} ${control.textContent.trim()}`,
          ),
        ),
      )
      .join(" | ") || "nothing";

  /** Is the focus on a message, or on the box around the messages? */
  function focusOnSaid(): string {
    const active = document.activeElement;
    return active !== null &&
      active !== document.body &&
      (active.matches(".ui-notice") ||
        active.querySelector(":scope > .ui-notice") !== null)
      ? ON_MESSAGE
      : focusNow();
  }

  /** What a screen reader hears by itself: only one part inside the message, which has all the
   * words. The box with the focus is read by the focus, so it is not such a part. */
  function heardNow(): string {
    const [box] = messages();
    if (box === undefined) return "no message";
    const LIVE = '[role="status"], [role="alert"], [aria-live]';
    const parts = [...box.querySelectorAll(LIVE)];
    const words = [...box.querySelectorAll("p")]
      .map((part) => part.textContent)
      .join(" ");
    const all = parts.map((part) => part.textContent).join(" ") === words;
    const busy = parts.some(
      (part) => part.getAttribute("aria-busy") === "true",
    );
    return `the box ${box.matches(LIVE) ? "is" : "is not"} a live part, ${String(parts.length)} in it with ${all ? "all" : "not all"} the words, ${busy ? "busy" : "not busy"}`;
  }

  function newUnitNow(): string {
    const button = [...document.querySelectorAll("button")].find(
      (item) => item.textContent.trim() === "New Unit",
    );
    if (button === undefined) return "no New Unit button";
    return button.matches(":disabled") ? "New Unit off" : "New Unit on";
  }

  /** New Unit closed when not all is saved, or that is not known. */
  interface Closed {
    what: string;
    start: NewUnit;
    /** What the message says in every state. */
    words: string;
    /** What it says more once the list is read. */
    onceRead: string;
    /** When the link to the Unit is there. */
    link: "always" | "once read" | "never";
  }
  const IS_THERE: Closed = {
    what: "The Unit gets a lost connection",
    start: { create: "lost", chosen: ["forRent", "terms"] },
    words: `${UNSURE} ${NOT_SENT}`,
    onceRead: THERE,
    link: "once read",
  };
  const IS_NOT_THERE: Closed = {
    what: "The Unit is lost on its way to the server",
    start: { create: "lost", neverArrived: true, chosen: [] },
    words: UNSURE,
    onceRead: NOT_THERE,
    link: "never",
  };
  const IN_PART: Closed = {
    what: "Rent and Services are refused",
    start: { terms: 422, chosen: ["terms"] },
    words: `Saved: Unit U203. Not saved: Rent and Services. ${CHECK_PAGE}`,
    onceRead: "",
    link: "always",
  };

  type ListRead = "reading" | "read" | "failed";
  /** The message over the list. With `oldLists` only the Settings lists failed. */
  function overList(
    state: string,
    kind: Closed,
    read: ListRead,
    oldLists = false,
  ) {
    const link =
      kind.link === "always" || (kind.link === "once read" && read === "read");
    const words = [
      kind.words,
      { reading: LIST_READING, read: kind.onceRead, failed: LIST_FAILED }[read],
      oldLists ? LISTS_OLD : "",
    ].filter((part) => part !== "");
    same(
      state,
      message("yellow", words.join(" "), [
        ...(link ? [OPEN] : []),
        ...(read === "failed" || oldLists ? [RETRY] : []),
      ]),
      messageNow(),
    );
    // A Unit that is saved in part is in the list at once, so New Unit stays on.
    same(
      `${state} (the button)`,
      kind.link === "always" || read === "read"
        ? "New Unit on"
        : "New Unit off",
      newUnitNow(),
    );
  }

  const focusIsOnMessage = (state: string) => {
    same(`${state} (the focus)`, ON_MESSAGE, focusOnSaid());
  };

  const heard = (state: string, busy: boolean) => {
    same(
      `${state} (what is heard)`,
      `the box is not a live part, 1 in it with all the words, ${busy ? "busy" : "not busy"}`,
      heardNow(),
    );
  };

  /** Presses the Retry of a message; false when there is none. */
  function retryMessage(): Promise<boolean> {
    const box = messages().find((item) => buttons("Retry", item).length > 0);
    return box === undefined ? Promise.resolve(false) : press("Retry", box);
  }

  /** Closes New Unit and lets the list be read, or lets that read and one Retry fail. */
  async function closeToList(kind: Closed, close: "Cancel" | "Escape") {
    const state = `${kind.what}, then ${close}`;
    const isNow = (when: string, read: ListRead) => {
      overList(`${state}, ${when}`, kind, read);
      focusIsOnMessage(`${state}, ${when}`);
      heard(`${state}, ${when}`, read === "reading");
    };
    for (const ends of ["read", "failed"] as const) {
      const { server } = await saveNewUnit(kind.start);
      let listComes = holdReads(server, "holdList");
      await closeWindow(close);
      isNow("while the list is read", "reading");
      if (ends === "failed") server.faults.units = "lost";
      await listComes();
      isNow(ends === "read" ? "the list is read" : "the read fails", ends);
      if (ends === "read") continue;
      for (const again of ["failed", "read"] as const) {
        listComes = holdReads(server, "holdList");
        if (again === "read") delete server.faults.units;
        if (!(await retryMessage())) break;
        isNow("while Retry reads", "reading");
        await listComes();
        isNow(again === "read" ? "Retry works" : "Retry fails", again);
      }
    }
  }

  /** How the page of the new Unit is opened: by itself when everything is saved, else with OK. */
  const PAGES = [
    {
      what: "Everything is saved",
      start: { chosen: [] },
      says: message("green", ADDED),
      failed: (words: string, controls: string[]) =>
        `${message("green", ADDED)} | ${message("yellow", `${IS_SAVED} ${words}`, controls)}`,
    },
    {
      what: `${IN_PART.what}, then OK`,
      start: IN_PART.start,
      says: message("yellow", IN_PART.words),
      failed: (words: string, controls: string[]) =>
        message("yellow", `${IN_PART.words} ${words}`, controls),
    },
  ];

  /** Saves, and opens the page of the Unit; its read waits until the test lets it go. */
  async function openItsPage(start: NewUnit) {
    const app = await openNewUnit(start);
    const unitComes = holdReads(app.server);
    await app.save();
    const dialog = dialogNow();
    if (dialog !== null) await press("OK", dialog);
    return { ...app, unitComes };
  }
  const NEW_PAGE = "#/units/unit-U203";

  const PLACES = ["the page of Unit U201", "another page of the app"] as const;
  type Place = (typeof PLACES)[number];
  const leaveTo = (app: NewUnitApp, place: Place) =>
    place === "the page of Unit U201" ? goTo("#/units/unit-U201") : app.away();
  const comeBack = (app: NewUnitApp, place: Place, address = "#/units") =>
    place === "the page of Unit U201" ? goTo(address) : app.back(address);

  /** Every window on the page of one Unit that changes it. */
  const UNIT_WINDOWS: readonly { name: string; button: string }[] = [
    { name: STATUS.label, button: STATUS.button },
    { name: UPDATE.label, button: UPDATE.button },
    { name: FOR_RENT.label, button: FOR_RENT.button },
    { name: "Change building", button: "Change building" },
    ...CARD_WINDOWS,
  ];
  /** Opens it with the button of its own card, or of the page when it has no card. */
  const openUnitWindow = ({ name, button }: (typeof UNIT_WINDOWS)[number]) =>
    press(
      button,
      [...document.querySelectorAll("h2")]
        .find((title) => title.textContent === name)
        ?.closest("section") ?? undefined,
    );

  it("TEST-FE-3025 (UX-42, UX-45) after New Unit the list or the page of the new Unit says what is saved, not saved, not known or not sent, and what its own read found", async () => {
    // ---- 1, 2, 3, 5 and 10: over the list, with the focus, New Unit and what is heard ----
    for (const kind of [IS_THERE, IS_NOT_THERE, IN_PART])
      for (const close of ["Cancel", "Escape"] as const)
        await closeToList(kind, close);

    // ---- 4: only a part of the list fails ----
    for (const kind of [IS_THERE, IN_PART])
      for (const [route, name] of [
        ["setup", "Settings lists"],
        ["leases", "Leases"],
        ["reservations", "Reservations"],
      ] as const) {
        const { server } = await saveNewUnit(kind.start);
        server.faults[route] = 500;
        await closeWindow("Cancel");
        const state = `${kind.what}, then Cancel, and only the ${name} fail`;
        overList(state, kind, "read", route === "setup");
        focusIsOnMessage(state);
        if (route !== "setup") continue;
        delete server.faults.setup;
        if (!(await retryMessage())) continue;
        overList(`${state}, then Retry works`, kind, "read");
        focusIsOnMessage(`${state}, then Retry works`);
      }

    // ---- 6: the menu shows a building that hides the Unit ----
    for (const kind of [
      {
        ...IS_THERE,
        start: { create: "lost", chosen: [], menu: "building-2" },
        words: `${UNSURE} Not sent: the building you chose.`,
      },
      {
        ...IN_PART,
        what: "The move is refused",
        start: { building: 409, chosen: [], menu: "building-2" },
        words: `Saved: Unit U203. Not saved: the building you chose (the Unit is in Building One). ${CHECK_PAGE}`,
      },
    ] satisfies Closed[]) {
      await saveNewUnit(kind.start);
      await closeWindow("Cancel");
      const state = `${kind.what}, with Building Two chosen in the menu`;
      overList(state, kind, "read");
      same(
        `${state} (the list)`,
        "for rent U301; not for rent none",
        listNow(),
      );
      const link = messages()[0]?.querySelector("a");
      if (link == null) continue;
      fireEvent.click(link);
      await settled();
      same(
        `${state}, then Open Unit U203`,
        `${NEW_PAGE}; the Unit is on the page; nothing`,
        `${window.location.hash}; ${unitShown() ? "the Unit is on the page" : "no Unit"}; ${messageNow()}`,
      );
    }

    // ---- 7: the page of the new Unit ----
    for (const { what, start, says, failed } of PAGES) {
      const isNow = (when: string, wanted: string) => {
        same(`${what}, ${when}`, wanted, messageNow());
        focusIsOnMessage(`${what}, ${when}`);
      };
      for (const [how, fault, words, controls] of [
        ["", undefined, "", []],
        ["with a lost connection", "lost", NOT_LOADED, [RETRY]],
        ["because the sign-in ended (401)", 401, SIGNED_OUT, []],
      ] as const) {
        const { server, unitComes } = await openItsPage(start);
        isNow("while the page loads", says);
        if (fault !== undefined) server.faults.unit = fault;
        await unitComes();
        if (fault === undefined) {
          isNow("the page is read", says);
          same(
            `${what} (the address)`,
            `${NEW_PAGE}; the Unit is on the page`,
            `${window.location.hash}; ${unitShown() ? "the Unit is on the page" : "no Unit"}`,
          );
          continue;
        }
        isNow(
          `the read of the page fails ${how}`,
          failed(words, [...controls]),
        );
        if (fault !== "lost") continue;
        delete server.faults.unit;
        if (await retryMessage()) isNow("then Retry works", says);
      }
    }

    // ---- 8: a later change on that page takes the message away ----
    for (const { what, start, says } of PAGES) {
      const { unitComes } = await openItsPage(start);
      await unitComes();
      same(`${what}, the page is read`, says, messageNow());
      await press("Change");
      const state = `${what}, then Change For rent`;
      same(
        `${state} (the window is open)`,
        "a window; nothing",
        `${dialogNow() === null ? "no window" : "a window"}; ${messageNow()}`,
      );
      await pressCancel();
      same(`${state}, then Cancel`, "nothing", messageNow());
      await save(FOR_RENT);
      same(
        `${state}, then Save`,
        message("green", "U203 is not for rent now."),
        messageNow(),
      );
    }

    // ---- 9: when the message over the list goes ----
    for (const kind of [IS_THERE, IN_PART]) {
      const closed = `${kind.what}, then Cancel`;
      // Once it was shown with a list that was read, it goes when the person leaves.
      const shownThenLeft = async (
        app: NewUnitApp,
        state: string,
        place: Place,
      ) => {
        await leaveTo(app, place);
        same(`${state}, on ${place}`, "nothing", messageNow());
        await comeBack(app, place);
        same(
          `${state}, back from ${place}, after it was shown with a list that was read`,
          "nothing; New Unit on",
          `${messageNow()}; ${newUnitNow()}`,
        );
      };
      for (const place of PLACES) {
        // Until then it is there again, also when the read ends while the person is away.
        for (const ends of ["works", "fails", "still runs"] as const) {
          const app = await saveNewUnit(kind.start);
          const listComes = holdReads(app.server, "holdList");
          await closeWindow("Cancel");
          await leaveTo(app, place);
          same(`${closed}, on ${place}`, "nothing", messageNow());
          if (ends === "fails") app.server.faults.units = "lost";
          if (ends !== "still runs") await listComes();
          await comeBack(app, place);
          const state = `${closed}, back from ${place}, and the read of the list ${ends === "still runs" ? ends : `${ends} meanwhile`}`;
          overList(
            state,
            kind,
            ends === "works" ? "read" : ends === "fails" ? "failed" : "reading",
          );
          if (ends === "fails") {
            await leaveTo(app, place);
            await comeBack(app, place);
            overList(`${state}, then away and back again`, kind, "failed");
            delete app.server.faults.units;
            if (!(await retryMessage())) continue;
          }
          if (ends === "still runs") await listComes();
          overList(`${state}, and then the list is read`, kind, "read");
          await shownThenLeft(app, closed, place);
        }
      }

      // A window on the page of another Unit says nothing about the new one, so the message stays.
      for (const opens of UNIT_WINDOWS)
        for (const read of ["still runs", "failed", "works meanwhile"] as const)
          for (const end of ["Cancel", "Save"] as const) {
            // Change status goes through every mix, the other windows only through the first one.
            if (
              opens.name !== STATUS.label &&
              (read !== "still runs" || end === "Save")
            )
              continue;
            const { server } = await saveNewUnit(kind.start);
            const listComes = holdReads(server, "holdList");
            await closeWindow("Cancel");
            if (read === "failed") {
              server.faults.units = "lost";
              await listComes();
            }
            await goTo("#/units/unit-U201");
            await openUnitWindow(opens);
            const state = `${closed}, the read of the list ${read}, then ${opens.name} and ${end} on the page of Unit U201`;
            same(
              `${state} (is the window there)`,
              "a window",
              dialogNow() === null ? "no window" : "a window",
            );
            if (read === "works meanwhile") await listComes();
            const opened = dialogNow();
            if (end === "Save" && opened !== null) STATUS.fill(opened);
            await press(end, opened ?? undefined);
            same(
              `${state} (is the window closed)`,
              "the window is closed",
              windowSays(),
            );
            await goTo("#/units");
            overList(
              `${state}, back on the list`,
              kind,
              read === "still runs"
                ? "reading"
                : read === "failed"
                  ? "failed"
                  : "read",
            );
            if (read === "works meanwhile") continue;
            if (read === "failed") {
              delete server.faults.units;
              if (!(await retryMessage())) continue;
            } else await listComes();
            overList(
              `${state}, back on the list, and then it is read`,
              kind,
              "read",
            );
          }

      const again = await saveNewUnit(kind.start);
      await closeWindow("Cancel");
      overList(`${closed}, the list is read`, kind, "read");
      await press("New Unit");
      same(
        `${closed}, then New Unit again`,
        "a window; nothing",
        `${dialogNow() === null ? "no window" : "a window"}; ${messageNow()}`,
      );
      await pressCancel();
      same(`${closed}, then New Unit and Cancel`, "nothing", messageNow());
      await again.reload();
      same(`${closed}, then a reload`, "nothing", messageNow());

      for (const read of [true, false]) {
        const { reload, server } = await saveNewUnit(kind.start);
        const listComes = holdReads(server, "holdList");
        await closeWindow("Cancel");
        if (read) await listComes();
        overList(`${closed}, before a reload`, kind, read ? "read" : "reading");
        if (!read) await listComes();
        await reload();
        same(`${closed}, then a reload`, "nothing", messageNow());
      }

      const other = await saveNewUnit(kind.start);
      const listComes = holdReads(other.server, "holdList");
      await closeWindow("Cancel");
      await other.draw(true, "property-2");
      await listComes();
      same(
        `${closed}, then another Property is opened`,
        "nothing; New Unit on",
        `${messageNow()}; ${newUnitNow()}`,
      );
      await other.draw(true);
      overList(
        `${closed}, back from another Property that was opened before the list was read`,
        kind,
        "read",
      );

      await saveNewUnit({ ...kind.start, menu: "" });
      await closeWindow("Cancel");
      for (const [id, name] of [
        ["building-2", "Building Two"],
        ["", "All buildings"],
      ] as const) {
        await chooseBuilding(id);
        overList(`${closed}, then ${name} in the menu`, kind, "read");
      }
    }

    // ---- 9: when the message on the page of the new Unit goes ----
    for (const { what, start, says } of PAGES) {
      const opened = async (menu?: string) => {
        const app = await openItsPage(
          menu === undefined ? start : { ...start, menu },
        );
        await app.unitComes();
        same(`${what}, the page is read`, says, messageNow());
        return app;
      };
      for (const place of PLACES) {
        const app = await opened();
        await leaveTo(app, place);
        same(`${what}, then ${place}`, "nothing", messageNow());
        await comeBack(app, place, NEW_PAGE);
        same(`${what}, back from ${place}`, "nothing", messageNow());
      }
      await opened();
      for (const address of ["#/units", NEW_PAGE]) {
        await goTo(address);
        same(`${what}, then ${address}`, "nothing", messageNow());
      }
      const property = await opened();
      for (const id of ["property-2", "property-1"]) {
        await property.draw(true, id);
        same(`${what}, then ${id} is opened`, "nothing", messageNow());
      }
      const fresh = await opened();
      await fresh.reload();
      same(`${what}, then a reload`, "nothing", messageNow());
      await opened("");
      await chooseBuilding("building-2");
      same(`${what}, then Building Two in the menu`, says, messageNow());
    }

    // ---- 11: the person chose no building, so none is named ----
    for (const [who, start] of NO_CHOICE) {
      const two: NewUnit = { ...start, chosen: ["forRent", "terms"] };
      const part: Closed = {
        ...IN_PART,
        start: { ...two, forRent: 409 },
        words: `Saved: Unit U203, Rent and Services. Not saved: Not for rent. ${CHECK_PAGE}`,
      };
      for (const kind of [
        { ...IS_THERE, start: { ...two, create: "lost" } } satisfies Closed,
        part,
      ]) {
        await saveNewUnit(kind.start);
        await closeWindow("Cancel");
        overList(
          `${who}, ${kind === part ? "For rent is refused" : "the Unit gets no clear answer"}, then Cancel`,
          kind,
          "read",
        );
      }
      const { unitComes } = await openItsPage(part.start);
      await unitComes();
      same(
        `${who}, For rent is refused, then OK`,
        message("yellow", part.words),
        messageNow(),
      );
    }
    nothingIsWrong();
  });

  // ---- New Unit when the Services cannot be read ----

  const LATER =
    "The Services could not be loaded. New Unit saves the Unit without them. Add them later on its page, or press Retry to choose them now.";
  /** After a part is saved, or that is not known: true in both cases. */
  const NOT_READ = "The Services could not be loaded.";
  const CANNOT_SAVE =
    "The Services could not be loaded, so this cannot be saved now. Open it again later.";

  /** The group Required Services of the open window. */
  const servicesGroup = () =>
    [...(dialogNow()?.querySelectorAll("fieldset") ?? [])].find(
      (group) =>
        group.querySelector("legend")?.textContent === "Required Services",
    );

  /** Its words, its Retry, and the Services that it offers. */
  function servicesNow(): string {
    const group = servicesGroup();
    if (group === undefined) return "no group Required Services";
    const texts = (selector: string) =>
      [...group.querySelectorAll(selector)].map((item) => item.textContent);
    return `${texts("p").join(" ") || "no words"}; ${buttons("Retry", group).length === 0 ? "no Retry" : "Retry"}; ${texts("label").join(", ") || "no Service"}`;
  }

  /** What was typed and chosen in New Unit, without the Services. */
  function typedNow(): string {
    const dialog = dialogNow();
    if (dialog === null) return "no window";
    const inWindow = within(dialog);
    const values = [
      /^Unit number/,
      /^Floor/,
      /^Building/,
      /^Notes/,
      /^Default Rent/,
    ].map((label) => inWindow.getByLabelText<HTMLInputElement>(label).value);
    const chosen = inWindow.getByLabelText<HTMLInputElement>("Not for rent");
    return `${values.join(", ")}, ${chosen.checked ? "Not for rent" : "For rent"}`;
  }

  it("TEST-FE-3027 (UX-42, UX-45) New Unit says that it saves the Unit without Services that could not be loaded, and Retry reads them and keeps what was typed", async () => {
    // ---- 1 and 2: the words are true: Save is on, and it saves the Unit without a Service ----
    for (const [chosen, sent, onServer] of [
      [[], "a new Unit", "building-1, for rent, Rent not set, Services none"],
      [
        ["forRent"],
        "a new Unit, For rent with version 1, Rent and Services with version 2",
        "building-1, not for rent, Rent 35000, Services none",
      ],
    ] as const) {
      const app = await openNewUnit({ services: 500, chosen });
      const dialog = dialogNow();
      if (dialog !== null && chosen.length > 0)
        fireEvent.change(
          within(dialog).getByLabelText("Default Rent per month"),
          { target: { value: "350" } },
        );
      same(
        "The Services failed",
        `${LATER}; Retry; no Service; Save on`,
        `${servicesNow()}; ${saveNow()}`,
      );
      await app.save();
      same(
        "The Services failed, then Save",
        `the window is closed; ${NEW_PAGE}; sent: ${sent}; ${onServer}`,
        `${windowSays()}; ${window.location.hash}; sent: ${app.server.writes.join(", ")}; ${app.onServer()}`,
      );
    }

    // ---- 3: Retry fails, then it works: what was typed stays, and the focus is on the group ----
    const {
      server,
      onServer,
      save: pressSave,
    } = await openNewUnit({
      services: 500,
      chosen: ["building", "forRent"],
    });
    const dialog = dialogNow();
    if (dialog === null) throw new Error("no New Unit window");
    for (const [label, value] of [
      ["Notes", "Near the stairs"],
      ["Default Rent per month", "350"],
    ] as const)
      fireEvent.change(within(dialog).getByLabelText(label), {
        target: { value },
      });
    const TYPED =
      "U203, FLOOR-F002, building-2, Near the stairs, 350, Not for rent";
    const isNow = (state: string, wanted: string) => {
      same(state, wanted, servicesNow());
      same(`${state} (what was typed)`, TYPED, typedNow());
      same(
        `${state} (the focus)`,
        "the focus is on the group Required Services",
        document.activeElement === servicesGroup()
          ? "the focus is on the group Required Services"
          : focusNow(),
      );
    };
    same("The Services failed (what was typed)", TYPED, typedNow());
    const listReads = server.listReads;
    let retried = false;
    for (const works of [false, true]) {
      const servicesCome = holdReads(server, "holdServices");
      if (works) delete server.faults.services;
      retried = await press("Retry", servicesGroup());
      same(
        `The Services failed, is there a Retry to press`,
        "yes",
        retried ? "yes" : "no",
      );
      if (!retried) break;
      isNow("Retry reads the Services", "Loading…; no Retry; no Service");
      await servicesCome();
      if (works) isNow("Retry works", "no words; no Retry; Parking, Wi-Fi");
      else isNow("Retry fails", `${LATER}; Retry; no Service`);
    }
    if (retried) {
      same(
        "Retry fails, then works (the reads)",
        "3 of the Services, 0 more of the list",
        `${String(server.serviceReads)} of the Services, ${String(server.listReads - listReads)} more of the list`,
      );
      fireEvent.click(within(dialog).getByLabelText("Parking"));
      await pressSave();
      same(
        "Retry works, then Parking and Save",
        "building-2, not for rent, Rent 35000, Services svc-parking",
        onServer(),
      );
    }

    // ---- once a part is saved, or that is not known, no Service can be chosen in this window: the
    // group says only what is true then, and the rest of the window keeps its words ----
    for (const [how, start, words, button, group] of [
      [
        "a part is saved, and Not for rent is refused",
        { forRent: 409 },
        `Saved: Unit U203. Not saved: Not for rent. ${CHECK_PAGE}`,
        "OK",
        `${NOT_READ}; no Retry; no Service`,
      ],
      [
        "a part is saved, and Not for rent gets no clear answer",
        { forRent: "lost" },
        `Saved: Unit U203. Not known if saved: Not for rent. ${CHECK_PAGE}`,
        "OK",
        `${NOT_READ}; no Retry; no Service`,
      ],
      [
        "the first save gets no clear answer",
        { create: "lost" },
        `${NOT_CLEAR} ${CHECK_LIST} Not sent: Not for rent.`,
        "Save off",
        `${NOT_READ}; no Retry; no Service`,
      ],
      [
        // Nothing is saved, so Save still saves the Unit, and a Service can still be chosen.
        "the first save is refused (404)",
        { create: 404 },
        NOT_SAVED,
        "Save on",
        `${LATER}; Retry; no Service`,
      ],
    ] as const)
      for (const retryRuns of [false, true]) {
        const app = await openNewUnit({
          ...start,
          services: 500,
          chosen: ["forRent"],
        });
        const servicesCome = holdReads(app.server, "holdServices");
        if (retryRuns) await press("Retry", servicesGroup());
        await app.save();
        await servicesCome();
        const state = `The Services failed, then ${how}${retryRuns ? ", and then Retry, pressed before Save, fails" : ""}`;
        same(state, group, servicesNow());
        newUnitSays(state, words, button);
      }

    // ---- 4: Rent and Services of one Unit cannot be saved without them, so it keeps its words ----
    const page = await openNewUnit({ services: 500, chosen: [] });
    await page.save();
    const card = [...document.querySelectorAll("h2")]
      .find((title) => title.textContent === "Rent and Services")
      ?.closest("section");
    await press("Change", card ?? undefined);
    same(
      "The Services failed, in the window Rent and Services of one Unit",
      `${CANNOT_SAVE}; no Retry; no Service`,
      servicesNow(),
    );
    await press("Save", dialogNow() ?? undefined);
    same(
      "The Services failed, then Save in Rent and Services of one Unit",
      "the window is open; sent: a new Unit",
      `${dialogNow() === null ? "the window is closed" : "the window is open"}; sent: ${page.server.writes.join(", ")}`,
    );
    nothingIsWrong();
  });

  const SERVICES_SIGNED_OUT =
    "Your sign-in has ended, so the Services could not be loaded. Reload the page and sign in again.";
  const SERVICES_NO_RIGHT =
    "Your account cannot see the Services. New Unit saves the Unit without them. Ask the Owner to add them.";
  const SERVICES_NO_RIGHT_ONE =
    "Your account cannot see the Services, so this cannot be saved here. Ask the Owner.";

  it("TEST-FE-3033 (UX-42, UX-45) New Unit, and Rent and Services of one Unit, say when the Services are missing because of an ended sign-in or a missing right, without Retry; after another failure New Unit keeps its Retry", async () => {
    /** Opens Rent and Services on the page of the new Unit, which was saved without a Service. */
    const openRentAndServices = async (fault: Fault) => {
      const app = await openNewUnit({ services: fault, chosen: [] });
      await app.save();
      await press(
        "Change",
        [...document.querySelectorAll("h2")]
          .find((title) => title.textContent === "Rent and Services")
          ?.closest("section") ?? undefined,
      );
      return app;
    };
    const kindOfMessage = () =>
      servicesGroup()
        ?.querySelector('[role="status"], [role="alert"]')
        ?.getAttribute("role") ?? "no message";

    for (const [how, fault, inNewUnit, inOneUnit] of [
      ["an ended sign-in (401)", 401, SERVICES_SIGNED_OUT, SERVICES_SIGNED_OUT],
      [
        "no right to see them (403)",
        403,
        SERVICES_NO_RIGHT,
        SERVICES_NO_RIGHT_ONE,
      ],
    ] as const) {
      // ---- New Unit ----
      const app = await openNewUnit({ services: fault, chosen: [] });
      let state = `The Services failed with ${how}, in New Unit`;
      same(
        state,
        `${inNewUnit}; no Retry; no Service; Save on; status; ${FOCUS}`,
        `${servicesNow()}; ${saveNow()}; ${kindOfMessage()}; ${focusNow()}`,
      );
      if (fault === 403) {
        await app.save();
        same(
          `${state}, then Save (the Unit is saved without them, as it says)`,
          `the window is closed; ${NEW_PAGE}; sent: a new Unit`,
          `${windowSays()}; ${window.location.hash}; sent: ${app.server.writes.join(", ")}`,
        );
      }

      // The first read fails for another reason, and Retry finds this one.
      const later = await openNewUnit({ services: 500, chosen: [] });
      later.server.faults.services = fault;
      await press("Retry", servicesGroup());
      same(
        `The Services failed (500), then Retry with ${how}, in New Unit`,
        `${inNewUnit}; no Retry; no Service; the focus is on the group`,
        `${servicesNow()}; ${document.activeElement === servicesGroup() ? "the focus is on the group" : focusNow()}`,
      );

      // Once a part is saved, New Unit saves nothing more, so it does not say that it does.
      await saveNewUnit({ services: fault, forRent: 409, chosen: ["forRent"] });
      state = `The Services failed with ${how}, and a part of New Unit is saved`;
      same(
        state,
        "does not say that New Unit saves the Unit; no Retry",
        `${servicesNow().includes("New Unit saves the Unit") ? "says" : "does not say"} that New Unit saves the Unit; ${buttons("Retry", servicesGroup()).length === 0 ? "no Retry" : "Retry"}`,
      );

      // ---- Rent and Services of one Unit ----
      const page = await openRentAndServices(fault);
      state = `The Services failed with ${how}, in Rent and Services of one Unit`;
      same(
        state,
        `${inOneUnit}; no Retry; no Service; status; ${FOCUS}`,
        `${servicesNow()}; ${kindOfMessage()}; ${focusNow()}`,
      );
      await press("Save", dialogNow() ?? undefined);
      same(
        `${state}, then Save`,
        "a window; sent: a new Unit",
        `${dialogNow() === null ? "no window" : "a window"}; sent: ${page.server.writes.join(", ")}`,
      );
    }

    // ---- any other failure: the words of today, with Retry in New Unit ----
    for (const fault of ["lost", "unreadable", 404, 422, 500] as const) {
      await openNewUnit({ services: fault, chosen: [] });
      same(
        `The Services failed (${String(fault)}), in New Unit`,
        `${LATER}; Retry; no Service; Save on`,
        `${servicesNow()}; ${saveNow()}`,
      );
      await openRentAndServices(fault);
      same(
        `The Services failed (${String(fault)}), in Rent and Services of one Unit`,
        `${CANNOT_SAVE}; no Retry; no Service`,
        servicesNow(),
      );
    }
    nothingIsWrong();
  });

  // ---- The History of one Unit when its read fails ----

  const NO_HISTORY = "No history yet.";
  const HISTORY_PART = "Not all of the History could be loaded.";
  const HISTORY_FAILED =
    "The History of this Unit could not be loaded, so lines may be missing on this page. Press Retry.";
  const MADE = "Unit created.";
  const DETAILS = "Unit details updated.";
  const HISTORY_PAGE = "#/units/unit-U201?view=history";

  const event = (action: string, day: string): UnitTimelineEvent => ({
    event_id: `event-${action}`,
    occurred_at: `${day}T03:00:00Z`,
    actor_id: "made-up-person",
    action,
    entity_type: "unit",
    reason: "",
    previous_state: null,
    resulting_state: null,
    correlation_id: `made-up-${action}`,
    outcome: "SUCCESS",
  });
  const UNIT_MADE = event("unit.created", "2026-01-05");
  const UNIT_CHANGED = event("unit.updated", "2026-01-06");

  const HISTORY_PLACES = ["card", "full page"] as const;
  type HistoryPlace = (typeof HISTORY_PLACES)[number];
  const historyAddress = (place: HistoryPlace) =>
    place === "card" ? "#/units/unit-U201" : HISTORY_PAGE;

  /** Those of these sentences and lines that the History shows, in the card or on the full page. */
  function historyShows(
    place: HistoryPlace,
    words = [NO_HISTORY, HISTORY_PART, MADE, DETAILS],
  ): string {
    if (
      place === "full page" &&
      document.querySelector("[data-record-title]")?.textContent !==
        "History · U201"
    )
      return "not the full History page";
    const text = place === "card" ? card("History") : document.body.textContent;
    return words.filter((part) => text.includes(part)).join(" ") || "nothing";
  }

  /** The notice of the page and its Retry. The full History page is one card and they stand in it,
   * so there every notice and every Retry counts. */
  const noticeNow = (place: HistoryPlace) =>
    `${warning(place === "full page")}; ${retryNow(place === "full page")}`;
  const retryOn = (place: HistoryPlace) => pressRetry(place === "full page");

  /** What a History without lines says in place of them; the messages of the page do not count. */
  function emptyHistory(place: HistoryPlace): string {
    const heading = [
      ...document.querySelectorAll(
        place === "card" ? "h2" : "[data-record-title]",
      ),
    ].find(
      (title) =>
        title.textContent === (place === "card" ? "History" : "History · U201"),
    );
    if (heading === undefined) return `no History, ${place}`;
    const root = place === "card" ? heading.closest("section") : document.body;
    return (
      [...(root?.querySelectorAll("p") ?? [])]
        .filter((words) => words.closest(".ui-notice") === null)
        .map((words) => words.textContent)
        .filter((words) => [NO_HISTORY, HISTORY_PART, READING].includes(words))
        .join(" ") || "nothing"
    );
  }

  it("TEST-FE-3029 (UX-42, UX-45) a History that could not be loaded, or whose Unit is read again after a saved change, is not called “No history yet.” in the card or on the full page; after a failed read a notice says so, the lines read earlier stay, and Retry reads it again", async () => {
    // ---- the first read fails ----
    for (const place of HISTORY_PLACES)
      for (const [how, fault] of UNCLEAR) {
        const server = await openPage({
          address: historyAddress(place),
          events: [UNIT_MADE],
          faults: { timeline: fault },
        });
        const state = `The ${place}, the History failed with ${how}`;
        const isNow = (when: string, shows: string, notice: string) => {
          same(`${state}${when} (the History)`, shows, historyShows(place));
          same(`${state}${when} (the notice)`, notice, noticeNow(place));
        };
        isNow("", HISTORY_PART, `${HISTORY_FAILED}; Retry`);
        same(
          `${state} (the kind of message, and the focus)`,
          "status, the focus is not on the message",
          `${document.querySelector(".ui-notice.warn")?.getAttribute("role") ?? "no message"}, ${focusOnMessage() === ON_MESSAGE ? ON_MESSAGE : "the focus is not on the message"}`,
        );
        if (place === "card")
          same(`${state} (the buttons)`, "change buttons on", changesNow());
        if (fault !== "lost") continue;
        for (const works of [false, true]) {
          if (works) delete server.faults.timeline;
          const before = [
            server.unitReads,
            server.historyReads,
            server.listReads,
          ];
          const unitComes = holdReads(server);
          if (!(await retryOn(place))) break;
          const retried = `, then Retry that ${works ? "works" : "fails too"}`;
          same(
            `${state}${retried}, while it reads`,
            `${READING}; no Retry; ${ON_MESSAGE}; not called empty`,
            `${noticeNow(place)}; ${focusOnMessage()}; ${historyShows(place, [NO_HISTORY]) === "nothing" ? "not called empty" : NO_HISTORY}`,
          );
          await unitComes();
          same(
            `${state}${retried} (new reads of the Unit, the History and the list)`,
            "1, 1, 1",
            [server.unitReads, server.historyReads, server.listReads]
              .map((reads, index) => reads - (before[index] ?? 0))
              .join(", "),
          );
          if (works) isNow(retried, MADE, "nothing; no Retry");
          else isNow(retried, HISTORY_PART, `${HISTORY_FAILED}; Retry`);
          same(
            `${state}${retried} (the focus)`,
            works ? FOCUS : ON_MESSAGE,
            works ? focusNow() : focusOnMessage(),
          );
        }
      }

    // The Leases give lines of their own: they show, and the notice says that others may be missing.
    await openPage({
      events: [UNIT_MADE],
      leases: [lease({ unit_id: "unit-U201", unit_number: "U201" })],
      faults: { timeline: 500 },
    });
    same(
      "The History failed, and a Lease gives a line",
      `Sok Dara moved in.; ${HISTORY_FAILED}; Retry`,
      `${historyShows("card", [NO_HISTORY, "Sok Dara moved in."])}; ${warning()}; ${retryNow()}`,
    );

    // ---- a later read fails: the lines read earlier stay ----
    for (const place of HISTORY_PLACES) {
      const server = await openPage({ events: [UNIT_MADE] });
      same("The History is read", MADE, historyShows("card"));
      server.faults.timeline = "lost";
      server.events.push(UNIT_CHANGED);
      await save(UPDATE);
      if (place === "full page") await goTo(HISTORY_PAGE);
      const state = `The ${place}, Update Unit saved, then the History failed`;
      same(
        state,
        `${UPDATE.saved} ${MADE}; ${HISTORY_FAILED}; Retry`,
        `${found([UPDATE.saved])} ${historyShows(place, [NO_HISTORY, MADE, DETAILS])}; ${noticeNow(place)}`,
      );
      delete server.faults.timeline;
      if (!(await retryOn(place))) continue;
      same(
        `${state}, then Retry works`,
        `${MADE} ${DETAILS}; nothing; no Retry; ${FOCUS}`,
        `${historyShows(place)}; ${noticeNow(place)}; ${focusNow()}`,
      );
    }

    // They stay for the same Unit only.
    const { server: two, save: saveNew } = await openNewUnit({ chosen: [] });
    two.events.push(UNIT_MADE);
    await saveNew();
    await goTo("#/units/unit-U201");
    same("The History of Unit U201 is read", MADE, historyShows("card"));
    two.faults.timeline = 500;
    await goTo(NEW_PAGE);
    same(
      "The History of Unit U201 is read, then the page of Unit U203 is opened and its History failed",
      `${NEW_PAGE}; ${HISTORY_PART}; ${HISTORY_FAILED}; Retry`,
      `${window.location.hash}; ${historyShows("card")}; ${warning()}; ${retryNow()}`,
    );

    // ---- an empty History: "No history yet." only when everything it is made of was read ----
    for (const place of HISTORY_PLACES) {
      const address = historyAddress(place);
      await openPage({ address });
      same(
        `The ${place}, every read works, and there is no line`,
        `${NO_HISTORY}; nothing; no Retry`,
        `${historyShows(place)}; ${noticeNow(place)}`,
      );
      for (const [route, name] of [
        ["unitLeases", "Leases"],
        ["reservations", "Reservations"],
      ] as const) {
        await openPage({ address, faults: { [route]: 500 } });
        same(
          `The ${place}, there is no line, and the ${name} failed`,
          `${HISTORY_PART}; ${LEASES_FAILED}; Retry`,
          `${historyShows(place)}; ${noticeNow(place)}`,
        );
      }

      // ---- the Unit is read again after a saved change: until that worked, it is not known ----
      for (const change of [UPDATE, STATUS, FOR_RENT])
        for (const [how, fault] of [
          ["works", undefined],
          ["fails", "lost"],
          ["fails because the sign-in ended (401)", 401],
        ] as const) {
          const server = await openPage();
          const unitComes = holdReads(server);
          await save(change);
          if (place === "full page") await goTo(HISTORY_PAGE);
          const state = `The ${place}, there is no line, and ${change.label} is saved`;
          same(
            `${state}, while the Unit is read again`,
            READING,
            emptyHistory(place),
          );
          if (fault !== undefined) server.faults.unit = fault;
          await unitComes();
          same(
            `${state}, and the new read of the Unit ${how}`,
            fault === undefined ? NO_HISTORY : HISTORY_PART,
            emptyHistory(place),
          );
          if (fault !== "lost") continue;
          delete server.faults.unit;
          if (await retryOn(place))
            same(
              `${state}, and the new read of the Unit ${how}, then Retry works`,
              NO_HISTORY,
              emptyHistory(place),
            );
        }
    }
    nothingIsWrong();
  });

  // ---- New Unit when Back or Forward opens the page of a Unit ----

  const U201_PAGE = "#/units/unit-U201";
  const WAYS = ["Back", "Forward"] as const;
  type Way = (typeof WAYS)[number];

  /** The real Back or Forward of the browser. A test has no phone width, so no window answers it. */
  async function browser(way: Way) {
    if (way === "Back") window.history.back();
    else window.history.forward();
    await settled();
  }
  /** From the list to the page of Unit U201, and from there to the list again. */
  const toUnit = (way: Way) => browser(way);
  const toList = (way: Way) => browser(way === "Back" ? "Forward" : "Back");

  /** Opens New Unit on the list, with the page of Unit U201 one Back or one Forward away. */
  async function openBeside(way: Way, start: NewUnit) {
    cleanup();
    if (way === "Back") window.location.hash = U201_PAGE;
    else {
      window.location.hash = "#/units";
      await settled();
      window.location.hash = U201_PAGE;
      await settled();
      await browser("Back");
    }
    await settled();
    return openNewUnit(start);
  }

  const windowNow = () =>
    dialogNow() === null ? "no window" : `a window with ${saveNow()}`;

  /** The page of Unit U201 says nothing about New Unit. */
  function unitPageIsQuiet(state: string) {
    same(
      `${state}, on the page of Unit U201`,
      `${U201_PAGE}; the Unit is on the page; no window; nothing; ${NOT_SAVING}`,
      `${window.location.hash}; ${unitShown() ? "the Unit is on the page" : "no Unit"}; ${windowNow()}; ${messageNow()}; ${savingNow()}`,
    );
  }
  /** The list with no message of New Unit and no window; New Unit is on. */
  function listIsQuiet(state: string) {
    same(
      state,
      `#/units; no window; nothing; ${NOT_SAVING}; New Unit on`,
      `${window.location.hash}; ${windowNow()}; ${messageNow()}; ${savingNow()}; ${newUnitNow()}`,
    );
  }

  const SAVING = "A new Unit is being saved…";
  const NOT_SAVING = "no words that a new Unit is being saved";
  /** Where the page says that a new Unit is being saved, and if it is a status message. */
  function savingNow(): string {
    const count = document.body.textContent.split(SAVING).length - 1;
    if (count === 0) return NOT_SAVING;
    const line = [...document.querySelectorAll('[role="status"]')].find(
      (part) => part.textContent.trim() === SAVING,
    );
    const list = document.querySelector(".ui-unitlist");
    const over =
      line !== undefined &&
      list !== null &&
      (line.compareDocumentPosition(list) &
        Node.DOCUMENT_POSITION_FOLLOWING) !==
        0;
    return `${SAVING} ${String(count)} time, ${line === undefined ? "no status message" : "a status message"}, ${over ? "over the list" : "not over the list"}`;
  }
  /** The list while New Unit still saves and its window is gone. */
  function listSaysSaving(state: string) {
    const others = messages().filter(
      (box) => box.textContent.trim() !== SAVING,
    );
    same(
      state,
      `#/units; no window; ${SAVING} 1 time, a status message, over the list; no other message; New Unit off`,
      `${window.location.hash}; ${windowNow()}; ${savingNow()}; ${others.length === 0 ? "no other message" : messageNow()}; ${newUnitNow()}`,
    );
  }

  const RETRY_LATER = "Retry when the service is available.";
  /** The list after the first save was refused and the window was gone: one yellow message without a
   * link or a button, with the focus, and New Unit is on again. */
  function listSaysRefused(state: string, number: string, why: string) {
    same(
      state,
      `#/units; no window; ${message("yellow", `Unit ${number} was not saved. ${why}`)}; ${NOT_SAVING}; New Unit on`,
      `${window.location.hash}; ${windowNow()}; ${messageNow()}; ${savingNow()}; ${newUnitNow()}`,
    );
    focusIsOnMessage(state);
  }
  /** The list with the message that New Unit left, and no window. */
  function listSaysLeft(state: string, kind: Closed, read: ListRead) {
    same(
      `${state} (the address and the window)`,
      `#/units; no window; ${NOT_SAVING}`,
      `${window.location.hash}; ${windowNow()}; ${savingNow()}`,
    );
    overList(state, kind, read);
    focusIsOnMessage(state);
    heard(state, read === "reading");
  }

  const LIST_SIGNED_OUT =
    "Your sign-in has ended, so the list of Units could not be loaded. Reload the page and sign in again.";
  const LIST_NO_RIGHT =
    "Your account cannot see the list of Units. Ask the Owner if you need it.";
  const LIST_WHY = [
    ["the sign-in ended (401)", 401, LIST_SIGNED_OUT],
    ["there is no right to see it (403)", 403, LIST_NO_RIGHT],
  ] as const;
  const UNITS_FAILED =
    "The Units could not be loaded. Retry when the service is available.";
  /** All the words of the messages over the list. */
  const saidOverList = () =>
    messages()
      .flatMap((box) => [...box.querySelectorAll("p")])
      .map((words) => words.textContent)
      .join(" ") || "nothing";

  /** The parts of the list that are on the screen, and the button New Unit. */
  function listParts(): string {
    const parts = [
      ["the table of Units", ".ui-unitlist"],
      ["the number cards", ".ui-kpis-row"],
      ["the Units not for rent", "#units-not-for-rent"],
    ].flatMap(([name = "", selector = ""]) =>
      document.querySelector(selector) === null ? [] : [name],
    );
    return `${parts.join(", ") || "no part of the list"}; ${newUnitNow()}`;
  }
  const WHOLE_LIST =
    "the table of Units, the number cards, the Units not for rent; New Unit on";
  const NO_LIST = "no part of the list; no New Unit button";

  it("TEST-FE-3031 (UX-42, UX-45) when Back or Forward opens the page of a Unit, New Unit closes, and the list says that a save still runs, and then that the Unit is not saved, saved in part or not known; a list of Units that could not be read because of an ended sign-in or a missing right says so, without Retry, and without the right only the list goes", async () => {
    for (const way of WAYS) {
      // ---- New Unit says "not known" or "saved in part", and then the page of a Unit opens ----
      for (const kind of [IS_THERE, IS_NOT_THERE, IN_PART])
        for (const listFirst of [true, false]) {
          const { server, save: pressSave } = await openBeside(way, kind.start);
          await pressSave();
          const before = server.listReads;
          const reads = (state: string) => {
            same(
              `${state} (new reads of the list)`,
              "1",
              String(server.listReads - before),
            );
          };
          const listComes = holdReads(server, "holdList");
          await toUnit(way);
          const state = `${kind.what}, then ${way}`;
          unitPageIsQuiet(state);
          if (listFirst) {
            await listComes();
            unitPageIsQuiet(`${state}, and the list is read`);
          }
          await toList(way);
          const back = `${state}, and on the list again`;
          if (!listFirst) {
            listSaysLeft(`${back}, while it is read`, kind, "reading");
            await listComes();
          }
          listSaysLeft(`${back}, and it is read`, kind, "read");
          reads(back);
          same(
            `${back} (the Units)`,
            kind === IS_NOT_THERE
              ? "for rent U201, U301; not for rent none"
              : FOR_RENT_NOW,
            listNow(),
          );

          // It was seen now, so it does not come a second time, and New Unit starts new.
          await toUnit(way);
          await toList(way);
          listIsQuiet(`${back}, then away and back once more`);
          if (dialogNow() !== null) continue;
          await press("New Unit");
          const number =
            dialogNow()?.querySelector<HTMLInputElement>("#unit-number")?.value;
          same(
            `${back}, then New Unit is pressed`,
            'a window with Save on, the number ""',
            `${windowNow()}, the number "${number ?? "is not there"}"`,
          );
          await pressCancel();
          listIsQuiet(`${back}, then New Unit and Cancel`);
          reads(`${back}, then New Unit and Cancel`);
        }

      // ---- the answer comes only after the page of a Unit is opened ----
      for (const kind of [IS_THERE, IN_PART])
        for (const onList of [false, true]) {
          const { server, save: pressSave } = await openBeside(way, kind.start);
          const answerComes = holdReads(server, "holdCreate");
          await pressSave();
          const before = server.listReads;
          const state = `${kind.what}, with an answer that comes only after ${way}`;
          same(
            `${state}, while New Unit is open and saves`,
            `a window; ${NOT_SAVING}`,
            `${dialogNow() === null ? "no window" : "a window"}; ${savingNow()}`,
          );
          await toUnit(way);
          unitPageIsQuiet(state);
          if (onList) {
            await toList(way);
            listSaysSaving(`${state}, on the list before the answer`);
          }
          const listComes = holdReads(server, "holdList");
          await answerComes();
          if (!onList) {
            unitPageIsQuiet(`${state}, and the answer is there`);
            await toList(way);
          }
          const there = `${state}, ${onList ? "on the list" : "on the page of Unit U201"} when it comes`;
          listSaysLeft(`${there}, while the list is read`, kind, "reading");
          await listComes();
          listSaysLeft(`${there}, and the list is read`, kind, "read");
          same(
            `${there} (new reads of the list)`,
            "1",
            String(server.listReads - before),
          );
        }

      // ---- a refusal that comes so late: nothing was saved, and the list says so and why ----
      for (const [number, fault, why] of [
        ["U203", 422, CHECK_DETAILS],
        // The list has a Unit with this number, and still there is no link to it.
        ["U301", 422, CHECK_DETAILS],
        ["U203", 401, RETRY_LATER],
        ["U203", 403, RETRY_LATER],
        ["U203", 404, RETRY_LATER],
      ] as const)
        for (const onList of [false, true]) {
          const app = await openBeside(way, { create: fault, chosen: [] });
          const dialog = dialogNow();
          if (dialog === null) throw new Error("no New Unit window");
          fireEvent.change(within(dialog).getByLabelText(/^Unit number/), {
            target: { value: number },
          });
          const refusalComes = holdReads(app.server, "holdCreate");
          await app.save();
          await toUnit(way);
          const state = `Unit ${number} is refused (${String(fault)}) only after ${way}, ${onList ? "on the list" : "on the page of Unit U201"} when the answer comes`;
          if (onList) {
            await toList(way);
            listSaysSaving(`${state}, before the answer`);
          }
          await refusalComes();
          if (!onList) {
            unitPageIsQuiet(state);
            await toList(way);
          }
          listSaysRefused(state, number, why);

          // It was seen over a list that was read, so it goes with the person or with New Unit.
          if (onList) {
            await toUnit(way);
            await toList(way);
            listIsQuiet(`${state}, then away and back once more`);
            continue;
          }
          await press("New Unit");
          same(
            `${state}, then New Unit is pressed`,
            "a window with Save on; nothing",
            `${windowNow()}; ${messageNow()}`,
          );
          await pressCancel();
          listIsQuiet(`${state}, then New Unit and Cancel`);
        }

      // ---- when everything is saved, the page of the new Unit opens, as without Back ----
      const whole = await openBeside(way, { chosen: [] });
      const answerComes = holdReads(whole.server, "holdCreate");
      await whole.save();
      await toUnit(way);
      await answerComes();
      let state = `Everything is saved, with an answer that comes only after ${way}`;
      same(
        state,
        `${NEW_PAGE}; no window; ${message("green", ADDED)}; ${NOT_SAVING}`,
        `${window.location.hash}; ${windowNow()}; ${messageNow()}; ${savingNow()}`,
      );
      await goTo("#/units");
      listIsQuiet(`${state}, then the list`);

      // ---- a person who only typed: no message, no new read, and no empty window ----
      const typed = await openBeside(way, {});
      const before = typed.server.listReads;
      await toUnit(way);
      state = `Typed and never saved, then ${way}`;
      unitPageIsQuiet(state);
      await toList(way);
      listIsQuiet(`${state}, and on the list again`);
      same(
        `${state}, and on the list again (what was sent, new reads of the list)`,
        "nothing, 0",
        `${typed.server.writes.join(", ") || "nothing"}, ${String(typed.server.listReads - before)}`,
      );
    }

    // ---- another Property takes New Unit away too: what it said, or says later, is not said over
    // the list of that Property, and waits over the list of its own ----
    for (const kind of [IS_THERE, IS_NOT_THERE, IN_PART])
      for (const late of [false, true]) {
        const app = await openNewUnit(kind.start);
        const answerComes = late ? holdReads(app.server, "holdCreate") : null;
        await app.save();
        await app.draw(true, "property-2");
        const state = `${kind.what}, ${late ? "with an answer that comes only after another Property is opened" : "then another Property is opened"}`;
        if (answerComes !== null) {
          // New Unit is off here too, so the line stands here too.
          listSaysSaving(`${state}, before the answer`);
          await answerComes();
        }
        listIsQuiet(state);
        same(
          `${state} (the Units of the other Property)`,
          "for rent U201; not for rent none",
          listNow(),
        );
        const before = app.server.listReads;
        await app.draw(true);
        const back = `${state}, and then its own Property again`;
        listSaysLeft(back, kind, "read");
        same(
          `${back} (the Units, new reads of the list)`,
          `${kind === IS_NOT_THERE ? "for rent U201, U301; not for rent none" : FOR_RENT_NOW}, 1`,
          `${listNow()}, ${String(app.server.listReads - before)}`,
        );
      }

    // A refusal waits for its own Property too, also when the app never sent the save. The app knows
    // that at once, so only here the window is gone before it is known.
    for (const [how, fault, why] of [
      ["is refused (422)", 422, CHECK_DETAILS],
      ["could not be sent, without a sign-in token", undefined, RETRY_LATER],
    ] as const) {
      const app = await openNewUnit({ create: fault, chosen: [] });
      const state = `Unit U203 ${how} only after another Property is opened`;
      if (fault === undefined) {
        cookie("");
        const [button] = buttons("Save", dialogNow() ?? undefined);
        if (button !== undefined) fireEvent.click(button);
        await app.draw(true, "property-2");
        same(`${state} (what was sent)`, "", app.server.writes.join(", "));
      } else {
        const answerComes = holdReads(app.server, "holdCreate");
        await app.save();
        await app.draw(true, "property-2");
        listSaysSaving(`${state}, before the answer`);
        await answerComes();
      }
      listIsQuiet(state);
      await app.draw(true);
      listSaysRefused(`${state}, and then its own Property again`, "U203", why);
    }

    // ---- another page of the app is no page of a Unit: the window stays with its words ----
    const hidden = await saveNewUnit(IS_THERE.start);
    const words = `${NOT_CLEAR} ${CHECK_LIST} ${NOT_SENT}`;
    newUnitSays("The Unit gets a lost connection", words, "Save off");
    await hidden.away();
    await hidden.back("#/units");
    newUnitSays(
      "The Unit gets a lost connection, then another page of the app and back",
      words,
      "Save off",
    );

    // ---- the list itself could not be read: the first time ----
    for (const [how, fault, why] of LIST_WHY) {
      const server = await openPage({
        address: "#/units",
        faults: { units: fault },
      });
      const firstLoad = (state: string, wanted: string) => {
        same(state, wanted, `${warning()}; ${retryNow()}; ${newUnitNow()}`);
      };
      const quiet = `${why}; no Retry; no New Unit button`;
      firstLoad(`The first read of the list, ${how}`, quiet);
      const other = await openPage({
        address: "#/units",
        faults: { units: 500 },
      });
      firstLoad(
        "The first read of the list, an error of the server (500)",
        `${UNITS_FAILED}; Retry; no New Unit button`,
      );
      other.faults.units = fault;
      if (await pressRetry())
        firstLoad(`The list failed (500), then Retry, and ${how}`, quiet);
      same(
        "The reads of the list",
        "1, 2",
        `${String(server.listReads)}, ${String(other.listReads)}`,
      );
    }

    // ---- and at a later read: after an ended sign-in the list stays, without the right it goes ----
    for (const [how, fault, why] of LIST_WHY) {
      const app = await openNewUnit({ chosen: [] });
      await pressCancel();
      const openAgain = async () => {
        await app.away();
        await app.back("#/units");
      };
      // One Unit is not for rent now, so every part of the list is there.
      app.server.unit = { ...app.server.unit, for_rent: false, version: 3 };
      await openAgain();
      const whole = `${WHOLE_LIST}; for rent U301; not for rent U201`;
      const partsNow = () => `${listParts()}; ${listNow()}`;
      same("The list is read (its parts)", whole, partsNow());
      app.server.faults.units = fault;
      await openAgain();
      const state = `The list is read again when the page is opened again, and ${how}`;
      same(state, `${why}; no Retry`, `${saidOverList()}; ${retryNow()}`);
      same(
        `${state} (its parts)`,
        fault === 401 ? whole : `${NO_LIST}; for rent none; not for rent none`,
        partsNow(),
      );
      delete app.server.faults.units;
      await openAgain();
      listIsQuiet(`${state}, then a read that works`);
      same(`${state}, then a read that works (its parts)`, whole, partsNow());

      for (const kind of [IS_THERE, IN_PART]) {
        const { server } = await saveNewUnit(kind.start);
        server.faults.units = fault;
        await closeWindow("Cancel");
        const closed = `${kind.what}, then Cancel, and ${how}`;
        const said = saidOverList();
        // One message or two, in any order: each sentence once, and nothing else.
        const both = [`${kind.words} ${why}`, `${why} ${kind.words}`];
        same(
          closed,
          `${kind.words} ${why}; no Retry`,
          `${both.includes(said) ? `${kind.words} ${why}` : said}; ${retryNow()}`,
        );
        if (fault === 403) same(`${closed} (its parts)`, NO_LIST, listParts());
        else
          same(
            `${closed} (the button)`,
            kind === IS_THERE ? "New Unit off" : "New Unit on",
            newUnitNow(),
          );
        focusIsOnMessage(closed);
      }
    }

    // ---- without the right only the list goes: an open New Unit and the page of a Unit stay ----
    const listIsGone = (state: string) => {
      same(
        `${state} (the list)`,
        `${LIST_NO_RIGHT}; no Retry; ${NO_LIST}`,
        `${saidOverList()}; ${retryNow()}; ${listParts()}`,
      );
    };
    for (const saving of [false, true]) {
      const app = await openNewUnit({});
      const typed = typedNow();
      const answerComes = saving ? holdReads(app.server, "holdCreate") : null;
      if (saving) await app.save();
      await app.away();
      app.server.faults.units = 403;
      await app.back("#/units");
      const state = `New Unit ${saving ? "still saves" : "is open with what was typed"}, and a later read of the list gets a 403`;
      same(
        `${state} (the window)`,
        `a window with U203, FLOOR-F002, building-2, , 350, Not for rent; ${NOT_SAVING}`,
        `${dialogNow() === null ? "no window" : `a window with ${typedNow()}`}; ${savingNow()}`,
      );
      same(`${state} (was it typed before)`, typed, typedNow());
      listIsGone(state);
      if (answerComes === null) await press("Save", dialogNow() ?? undefined);
      else await answerComes();
      same(
        `${state}, and then the Unit is saved`,
        `${NEW_PAGE}; the Unit is on the page; no window; ${ADDED}; building-2, not for rent, Rent 35000, Services svc-parking`,
        `${window.location.hash}; ${unitShown() ? "the Unit is on the page" : "no Unit"}; ${windowNow()}; ${found([ADDED])}; ${app.onServer()}`,
      );
    }

    const onPage = await openNewUnit({ chosen: [] });
    await pressCancel();
    await onPage.away();
    const lateList = holdReads(onPage.server, "holdList");
    await onPage.back("#/units");
    await goTo(U201_PAGE);
    await press(UPDATE.button);
    const update = dialogNow();
    if (update === null) throw new Error("no Update Unit window");
    UPDATE.fill(update);
    const details = card("Unit details");
    onPage.server.faults.units = 403;
    await lateList();
    const pageState =
      "The page of Unit U201 is open with Update Unit, and a later read of the list gets a 403";
    same(
      pageState,
      `${U201_PAGE}; the Unit is on the page; Update Unit with ${UPDATE.shows}; ${details}`,
      `${window.location.hash}; ${unitShown() ? "the Unit is on the page" : "no Unit"}; Update Unit with ${dialogNow()?.querySelector<HTMLTextAreaElement>("#unit-notes")?.value ?? "no window"}; ${card("Unit details")}`,
    );
    await pressCancel();
    same(`${pageState}, then Cancel`, "change buttons on", changesNow());
    await goTo("#/units");
    listIsGone(`${pageState}, then the list`);
    nothingIsWrong();
  });
});
