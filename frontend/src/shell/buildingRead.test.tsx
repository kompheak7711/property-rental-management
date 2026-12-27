// Tasks T110 and T111 (UX-42, UX-45, DL-250): the Building switch at the top of the side menu
// when the list of buildings is slow or cannot be read. TEST-FE-3009. Made-up data only.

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

import { App } from "../App";
import {
  type Building,
  type BuildingApi,
  BuildingUnavailableError,
} from "../buildingClient";
import type { DepositApi } from "../depositClient";
import type { LeaseApi, LeaseResource } from "../leaseClient";
import { MANAGER, openReports, PROPERTY } from "../reports/reportsTestData";
import type { UnitApi, UnitResource } from "../unitClient";
import { AppShell } from "./AppShell";
import {
  BUILDING_KEY,
  BuildingChoiceProvider,
  useBuildingChoice,
} from "./buildingChoice";

type BuildingsRead = BuildingApi["list"];
type UnitsRead = UnitApi["list"];

const FAILED = "The list of buildings could not be loaded. Press Retry.";
const READING = "Loading the list of buildings…";

let device = new Map<string, string>();

beforeEach(() => {
  // A device of its own: Node on some computers has no storage that works in a test.
  device = new Map();
  vi.stubGlobal("localStorage", {
    clear: () => {
      device.clear();
    },
    getItem: (key: string) => device.get(key) ?? null,
    key: (index: number) => [...device.keys()][index] ?? null,
    get length() {
      return device.size;
    },
    removeItem: (key: string) => {
      device.delete(key);
    },
    setItem: (key: string, value: string) => {
      device.set(key, value);
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function building(
  id: string,
  name: string,
  order: number,
  extra: Partial<Building> = {},
): Building {
  return {
    building_id: id,
    property_id: PROPERTY,
    name_en: name,
    name_km: null,
    address_text: `Made-up street of ${name}`,
    description: null,
    takes_short_stays: false,
    sort_order: order,
    removed: false,
    unit_count: 1,
    version: 1,
    ...extra,
  };
}

const ONE = building("building-1", "Building One", 0);
const TWO = building("building-2", "Building Two", 1);
const THREE = building("building-3", "Building Three", 2);

const list = (...items: Building[]) => ({ items, can_manage: false });
const good: BuildingsRead = () => Promise.resolve(list(ONE, TWO));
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

const unitsRead: UnitsRead = () =>
  Promise.resolve({
    items: [
      { unit_id: "unit-U101", unit_number: "U101", building_id: "building-1" },
      { unit_id: "unit-B101", unit_number: "B101", building_id: "building-2" },
    ] as UnitResource[],
    next_cursor: null,
    can_manage: false,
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

/** What a list and a paper of the app get from the building choice. */
function Probe() {
  const choice = useBuildingChoice();
  const shown = ["unit-U101", "unit-B101", "unit-none"].filter((id) =>
    choice.showsUnit(id),
  );
  return (
    <>
      <p data-testid="probe">{shown.join(", ")}</p>
      <p data-testid="paper">
        {choice.buildingOfUnitNumber("B101")?.address_text ?? "none"}
      </p>
    </>
  );
}

/** Opens the app's frame; another page of the app reads the buildings again. */
function open(buildings: BuildingsRead, property = PROPERTY) {
  const buildingApi = { list: vi.fn(buildings) };
  const unitApi = { list: vi.fn(unitsRead) };
  const tree = (page: string, propertyId: string) => (
    <BuildingChoiceProvider
      buildingApi={buildingApi}
      propertyId={propertyId}
      refreshKey={page}
      unitApi={unitApi}
    >
      <AppShell
        buildId="test-build"
        capabilities={null}
        displayName="Test Person"
        environment="development"
        language="en"
        notice={null}
        now={() => Date.parse("2026-11-20T03:00:00Z")}
        onLanguageChange={() => undefined}
        onSignOut={() => undefined}
        page="units"
        signOutDisabled={false}
      >
        <Probe />
      </AppShell>
    </BuildingChoiceProvider>
  );
  const view = render(tree("units", property));
  return {
    buildings: buildingApi.list,
    units: unitApi.list,
    openPage: (page: string, propertyId = property) => {
      view.rerender(tree(page, propertyId));
    },
  };
}

function menu(): HTMLElement {
  const nav = document.getElementById("shell-nav");
  if (nav === null) throw new Error("No side menu");
  return nav;
}

function switchBox(): HTMLSelectElement | null {
  return within(menu()).queryByLabelText<HTMLSelectElement>("Building");
}

function retryButton(): HTMLElement | null {
  return within(menu()).queryByRole("button", { name: "Retry" });
}

function noticeNow(): string {
  const text = document.body.textContent;
  return (
    [FAILED, READING].filter((sentence) => text.includes(sentence)).join(" ") ||
    "none."
  );
}

/** The menu's switch and its notice, and what a list shows, in one line. */
function look(): string {
  const box = switchBox();
  const chosen =
    box === null
      ? "gone"
      : `${box.selectedOptions[0]?.textContent ?? "nothing"} of ${[
          ...box.options,
        ]
          .map((option) => option.textContent)
          .join(", ")}`;
  const probe = screen.queryByTestId("probe")?.textContent ?? "";
  return `Switch: ${chosen}. Lists show: ${probe}. Notice: ${noticeNow()}`;
}

const looks = (chosen: string, units: string, notice: string) =>
  `Switch: ${chosen}. Lists show: ${units}. Notice: ${notice}`;

const NAMES = "All buildings, Building One, Building Two";
const ALL_UNITS = "unit-U101, unit-B101, unit-none";
// A record with no known Unit shows under every building (DL-250).
const TWO_UNITS = "unit-B101, unit-none";
const TWO_CHOSEN = looks(`Building Two of ${NAMES}`, TWO_UNITS, "none.");
const TWO_FAILED = looks(`Building Two of ${NAMES}`, TWO_UNITS, FAILED);
const ALL_CHOSEN = looks(`All buildings of ${NAMES}`, ALL_UNITS, "none.");
const ALL_FAILED = looks(`All buildings of ${NAMES}`, ALL_UNITS, FAILED);
const NO_SWITCH = looks("gone", ALL_UNITS, "none.");

/** Waits for what the menu must show; when it does not come, the test goes on and says so. */
async function sees(state: string, expected: string) {
  await waitFor(
    () => {
      if (look() !== expected) throw new Error("not yet");
    },
    { timeout: 1_500 },
  ).catch(() => undefined);
  await settled();
  const found = look();
  const fault =
    found.startsWith("Switch: gone") && !expected.startsWith("Switch: gone")
      ? "the Building switch is gone and the choice is lost"
      : "the side menu or the lists are wrong";
  expect
    .soft(
      found,
      `The list of buildings ${state}: ${fault}; expected "${expected}"; found "${found}"`,
    )
    .toBe(expected);
}

/** The building that a paper names for Unit B101, by its address. */
function paperNames(state: string, expected: string) {
  const found = screen.getByTestId("paper").textContent;
  expect
    .soft(
      found,
      `The list of buildings ${state}: the address on a paper of Unit B101 is "${found}", not "${expected}"`,
    )
    .toBe(expected);
}

/** "kept", or "lost": nothing has the focus, or a button that is off, which a browser drops. */
function focusState(): string {
  const place = document.activeElement;
  if (place === null || place === document.body) return "lost";
  return place instanceof HTMLButtonElement && place.disabled ? "lost" : "kept";
}

function focusStays(state: string) {
  expect.soft(focusState(), `The focus is lost: ${state}`).toBe("kept");
}

/** Presses Retry as a person does; false, and a failed check, when there is none. */
function pressRetry(state: string): boolean {
  const retry = retryButton();
  expect
    .soft(retry, `The list of buildings ${state}: the menu has no Retry`)
    .not.toBeNull();
  if (retry === null) return false;
  retry.focus();
  fireEvent.click(retry);
  return true;
}

function choose(buildingId: string) {
  const box = switchBox();
  if (box !== null) fireEvent.change(box, { target: { value: buildingId } });
}

/** A visit where the buildings can be read and one is chosen; the device then keeps it. */
async function visit(chosen = "building-2", buildings: BuildingsRead = good) {
  device.clear();
  const app = open(buildings);
  await waitFor(() => {
    expect(switchBox()).not.toBeNull();
  });
  choose(chosen);
  await settled();
  return app;
}

const lease = (unit: string) =>
  ({
    lease_id: `lease-${unit}`,
    property_id: PROPERTY,
    unit_id: `unit-${unit}`,
    unit_number: unit,
    primary_tenant_id: `customer-${unit}`,
    primary_tenant_name: `Tenant ${unit}`,
    status: "SIGNED",
    start_date: "2026-01-01",
    end_date: "2099-12-31",
    monthly_rent_usd_cents: 50000,
    predecessor_lease_id: null,
    actual_termination_date: null,
    created_at: "2026-01-01T03:00:00Z",
    signers: [],
    occupancies: [],
  }) as unknown as LeaseResource;

const SESSION = {
  actor_id: "actor-1",
  authenticated_at: "2026-08-22T10:00:00Z",
  last_activity_at: "2026-08-22T10:00:00Z",
  idle_expires_at: "2099-08-22T10:30:00Z",
  absolute_expires_at: "2099-08-23T10:00:00Z",
  mfa_assurance: "totp",
  reauthenticated_at: null,
};

/** The whole signed-in app on Leases, for a person with these rights. The app itself knows the
 * rights, so this needs no word for them in the building choice. */
function openApp(rights: string[], buildings: BuildingsRead, units: UnitsRead) {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>((input) => {
      const address = input instanceof Request ? input.url : input.toString();
      return Promise.resolve(
        address.includes("/auth/session")
          ? new Response(
              JSON.stringify({ data: SESSION, meta: { request_id: "test" } }),
            )
          : new Response(JSON.stringify({ error: {} }), { status: 403 }),
      );
    }),
  );
  window.history.replaceState(null, "", "#/leases");
  const buildingApi = { list: vi.fn(buildings) };
  const unitApi = { list: vi.fn(units) };
  render(
    <App
      accessApi={{
        read: () =>
          Promise.resolve({
            actor_id: SESSION.actor_id,
            capabilities: rights.map((capability) => ({
              capability,
              property_ids: [PROPERTY],
            })),
          }),
      }}
      buildId="test-build"
      buildingApi={buildingApi}
      depositApi={
        {
          leaseDeposits: () =>
            Promise.resolve({ items: [], can_manage: false }),
        } as unknown as DepositApi
      }
      environment="development"
      leaseApi={
        {
          list: () =>
            Promise.resolve({
              items: [lease("U101"), lease("B101")],
              next_cursor: null,
              can_create: false,
            }),
        } as unknown as LeaseApi
      }
      unitApi={unitApi as unknown as UnitApi}
    />,
  );
  return { buildings: buildingApi.list, units: unitApi.list };
}

/** The Leases on the list of the app. */
const leasesShown = () =>
  screen
    .queryAllByRole("link", { name: /^[UB]101$/ })
    .map((link) => link.textContent)
    .sort()
    .join(", ") || "none";

describe("The Building switch when the list of buildings cannot be read (tasks T110 and T111)", () => {
  it("TEST-FE-3009 (UX-42, UX-45, DL-250) the last good list of buildings and the choice stay while the list is read and when that read fails, after a reload and after a page change, with a notice and Retry under the switch that keep the focus; a removed building gives All buildings; a list kept for one Property never shows for another; Reports asks only for the building; one building, or no right to read Units, shows no switch and no notice", async () => {
    // ---- the first visit: as today ----
    let app = await visit("");
    await sees("was read", ALL_CHOSEN);
    choose("building-2");
    await sees("was read", TWO_CHOSEN);
    paperNames("was read", "Made-up street of Building Two");
    expect
      .soft(
        [...device.values()].join(" "),
        "The device keeps an address of a building",
      )
      .not.toContain("Made-up street");
    cleanup();

    // ---- a reload: the list is slow, then it fails ----
    let slow = later();
    app = open(slow.read);
    await sees("is still being read after a reload", TWO_CHOSEN);
    expect
      .soft(
        app.units.mock.calls.length,
        "The Units wait for the list of buildings after a reload; the reads of the Units",
      )
      .toBeGreaterThan(0);
    // The address is not kept on the device, so a paper names no building yet.
    paperNames("is still being read after a reload", "none");
    slow.fail(new Error("offline"));
    await sees("failed", TWO_FAILED);
    paperNames("failed", "none");
    cleanup();

    // ---- a reload: the first read fails; Retry fails, then works ----
    const second = later();
    const third = later();
    app = open(
      vi
        .fn<BuildingsRead>()
        .mockImplementationOnce(broken)
        .mockImplementationOnce(second.read)
        .mockImplementationOnce(third.read)
        .mockImplementation(good),
    );
    await sees("failed", TWO_FAILED);
    const box = switchBox();
    const notice = [...menu().querySelectorAll("*")].find(
      (part) => part.textContent === FAILED,
    );
    expect
      .soft(
        box !== null &&
          notice !== undefined &&
          (box.compareDocumentPosition(notice) &
            Node.DOCUMENT_POSITION_FOLLOWING) !==
            0,
        "The list of buildings failed: the notice does not stand under the switch in the side menu",
      )
      .toBe(true);
    if (pressRetry("failed")) {
      await sees(
        "is read by Retry",
        looks(`Building Two of ${NAMES}`, TWO_UNITS, READING),
      );
      focusStays("Retry reads the list of buildings");
      expect
        .soft(
          app.buildings.mock.calls.length,
          "Retry reads the list of buildings once; the reads after the first Retry",
        )
        .toBe(2);
      second.fail(new Error("offline"));
      await sees("failed a second time", TWO_FAILED);
      focusStays("Retry failed");
      if (pressRetry("failed a second time")) {
        await settled();
        third.answer(list(ONE, TWO));
        await sees("was read by Retry", TWO_CHOSEN);
        focusStays("Retry read the list and the notice went away");
        paperNames("was read by Retry", "Made-up street of Building Two");
      }
    }
    cleanup();

    // ---- the read after a page change fails, then the next one works ----
    app = await visit(
      "building-2",
      vi
        .fn<BuildingsRead>()
        .mockImplementationOnce(good)
        .mockImplementationOnce(broken)
        .mockImplementation(good),
    );
    await sees("was read", TWO_CHOSEN);
    app.openPage("leases");
    await sees("failed after a page change", TWO_FAILED);
    paperNames("failed after a page change", "Made-up street of Building Two");
    app.openPage("invoices");
    await sees("was read after a page change", TWO_CHOSEN);
    cleanup();

    // ---- All buildings chosen: the switch stays too ----
    await visit("");
    cleanup();
    slow = later();
    open(slow.read);
    await sees("is still being read, with All buildings chosen", ALL_CHOSEN);
    slow.fail(new Error("offline"));
    await sees("failed, with All buildings chosen", ALL_FAILED);
    choose("building-2");
    await sees("failed, and the person chooses Building Two", TWO_FAILED);
    cleanup();

    // ---- the device keeps only the choice, as a device of today does ----
    device.clear();
    device.set(BUILDING_KEY, "building-2");
    slow = later();
    open(slow.read);
    const ONLY_ID = "the chosen building of All buildings, the chosen building";
    await sees(
      "is still being read, and the device keeps only the choice",
      looks(ONLY_ID, TWO_UNITS, "none."),
    );
    slow.fail(new Error("offline"));
    await sees(
      "failed, and the device keeps only the choice",
      looks(ONLY_ID, TWO_UNITS, FAILED),
    );
    cleanup();

    // ---- the chosen building was removed ----
    await visit();
    cleanup();
    slow = later();
    open(slow.read);
    await sees("is still being read after a building was removed", TWO_CHOSEN);
    slow.answer(list(ONE, { ...TWO, removed: true }, THREE));
    await sees(
      "was read after a building was removed",
      looks(
        "All buildings of All buildings, Building One, Building Three",
        ALL_UNITS,
        "none.",
      ),
    );
    expect
      .soft(
        device.get(BUILDING_KEY) ?? "nothing",
        "The chosen building was removed: the device still keeps it as the choice",
      )
      .toBe("nothing");
    cleanup();

    // ---- one building left: no switch, also when the next read fails ----
    await visit();
    cleanup();
    open(() => Promise.resolve(list(ONE, { ...TWO, removed: true })));
    await sees("was read and has one building left", NO_SWITCH);
    cleanup();
    open(broken);
    await sees("failed after it had one building left", NO_SWITCH);
    cleanup();

    // ---- one building, as today: no switch, no notice and no more reads ----
    device.clear();
    app = open(() => Promise.resolve(list(ONE)));
    await sees("has one building", NO_SWITCH);
    app.openPage("leases");
    await sees("has one building after a page change", NO_SWITCH);
    const reads = () =>
      `buildings ${String(app.buildings.mock.calls.length)}, Units ${String(app.units.mock.calls.length)}`;
    expect
      .soft(reads(), "The reads of a business with one building on two pages")
      .toBe("buildings 2, Units 0");
    cleanup();
    app = open(broken);
    await sees("failed for a business with one building", NO_SWITCH);
    expect
      .soft(
        reads(),
        "The reads of a business with one building, when one fails",
      )
      .toBe("buildings 1, Units 0");
    cleanup();

    // ---- a list kept for Property 1 is never shown for Property 2 ----
    const ofOther = {
      property_id: "property-2",
      address_text: null,
    };
    const NORTH = building("building-7", "North House", 0, ofOther);
    const SOUTH = building("building-8", "South House", 1, ofOther);
    const noOtherName = (state: string) => {
      const text = document.body.textContent;
      const names = ["Building One", "Building Two"].filter((name) =>
        text.includes(name),
      );
      expect
        .soft(
          names.join(", ") || "none",
          `Property 2 shows buildings of Property 1 while its list of buildings ${state}`,
        )
        .toBe("none");
    };
    const OTHER_ALL = looks(
      "All buildings of All buildings, North House, South House",
      ALL_UNITS,
      "none.",
    );
    // After a reload, from the device.
    for (const answers of [true, false]) {
      await visit();
      cleanup();
      slow = later();
      open(slow.read, "property-2");
      await settled();
      noOtherName("is read after a reload");
      if (answers) {
        slow.answer(list(NORTH, SOUTH));
        await sees("of Property 2 was read after a reload", OTHER_ALL);
        noOtherName("was read after a reload");
      } else {
        slow.fail(new Error("offline"));
        await settled();
        noOtherName("failed after a reload");
      }
      cleanup();
    }
    // In the open app, from its memory.
    for (const answers of [true, false]) {
      const other = later();
      app = await visit("building-2", (property) =>
        property === PROPERTY ? good(property) : other.read(),
      );
      await sees("of Property 1 was read", TWO_CHOSEN);
      app.openPage("units", "property-2");
      await settled();
      noOtherName("is read in the open app");
      if (answers) {
        other.answer(list(NORTH, SOUTH));
        await sees("of Property 2 was read in the open app", OTHER_ALL);
        noOtherName("was read in the open app");
      } else {
        other.fail(new Error("offline"));
        await settled();
        noOtherName("failed in the open app");
      }
      cleanup();
    }

    // ---- Reports asks the server only for the chosen building ----
    for (const [state, buildings] of [
      [
        "is still being read after a reload",
        () => new Promise<never>(() => undefined),
      ],
      ["failed after a reload", broken],
    ] as const) {
      await visit();
      cleanup();
      const buildingApi = { list: buildings };
      const unitApi = { list: unitsRead };
      const reports = openReports({
        hash: "#/reports/total_income",
        capabilities: MANAGER,
        wrapper: (inner) => (
          <BuildingChoiceProvider
            buildingApi={buildingApi}
            propertyId={PROPERTY}
            refreshKey="reports"
            unitApi={unitApi}
          >
            {inner}
          </BuildingChoiceProvider>
        ),
      });
      await settled();
      const asked = reports.totals.mock.calls.map(
        ([, , filter]) => filter?.buildingId ?? "all buildings",
      );
      expect
        .soft(
          [...new Set(asked)].join(", ") || "nothing",
          `The list of buildings ${state} and Building Two is chosen: Reports asks for the wrong building`,
        )
        .toBe("building-2");
      cleanup();
    }

    // ---- the whole app: a person with the right to read Units keeps the switch ----
    await visit();
    cleanup();
    openApp(["leases.read", "units.read"], broken, unitsRead);
    await screen.findByRole("link", { name: "B101" });
    await waitFor(
      () => {
        if (switchBox() === null || leasesShown() !== "B101")
          throw new Error("not yet");
      },
      { timeout: 1_500 },
    ).catch(() => undefined);
    const inApp = () =>
      `Switch: ${switchBox()?.selectedOptions[0]?.textContent ?? "gone"}. Leases: ${leasesShown()}. Notice: ${noticeNow()}`;
    expect
      .soft(
        inApp(),
        "The whole app, a person who may read Units, and the list of buildings failed: the Building switch, the Leases and the notice",
      )
      .toBe(`Switch: Building Two. Leases: B101. Notice: ${FAILED}`);
    cleanup();

    // ---- the whole app: no right to read Units, as today, on a device that keeps a choice ----
    await visit();
    cleanup();
    const refused = () => Promise.reject(new BuildingUnavailableError());
    const noRight = openApp(["leases.read"], refused, refused);
    await screen.findByRole("link", { name: "B101" });
    await settled();
    expect
      .soft(
        inApp(),
        "The whole app, a person who may not read Units: the Building switch, the Leases and the notice",
      )
      .toBe("Switch: gone. Leases: B101, U101. Notice: none.");
    expect
      .soft(
        document.body.textContent.includes("Building Two") ||
          document.body.textContent.includes("the chosen building"),
        "The whole app, a person who may not read Units: the app names a building",
      )
      .toBe(false);
    expect
      .soft(
        noRight.units.mock.calls.length,
        "The whole app, a person who may not read Units: the reads of the Units",
      )
      .toBe(0);
    expect
      .soft(
        noRight.buildings.mock.calls.length,
        "The whole app, a person who may not read Units: more reads of the buildings than today",
      )
      .toBeLessThanOrEqual(1);
  });
});
