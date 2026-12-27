// Task T110 (UX-45, UI-012, UI-014, DL-250): the Receipt while the building of its Unit is read,
// and when it could not be loaded. TEST-FE-3017. Made-up data only.

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Building, BuildingApi } from "../buildingClient";
import type { InvoicesData } from "../invoices/invoicesData";
import { BuildingChoiceProvider } from "../shell/buildingChoice";
import type { UnitApi, UnitResource } from "../unitClient";
import type { ReceiptView } from "./paymentsClient";
import { ReceiptPage } from "./ReceiptPage";
import { pyt } from "./text";

type BuildingsRead = BuildingApi["list"];
type UnitsRead = UnitApi["list"];

const PROPERTY = "property-1";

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

function building(id: string, name: string, order: number): Building {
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
  };
}

const ONE = building("building-1", "Building One", 0);
const TWO = building("building-2", "Building Two", 1);
const THREE = building("building-3", "Building Three", 2);

const good: BuildingsRead = () =>
  Promise.resolve({ items: [ONE, TWO], can_manage: false });
const single: BuildingsRead = () =>
  Promise.resolve({ items: [ONE], can_manage: false });
const broken = () => Promise.reject(new Error("offline"));
const goodUnits: UnitsRead = () =>
  Promise.resolve({
    items: [
      { unit_id: "unit-U101", unit_number: "U101", building_id: "building-1" },
      { unit_id: "unit-B101", unit_number: "B101", building_id: "building-2" },
    ] as UnitResource[],
    next_cursor: null,
    can_manage: false,
  });

/** This read, but its answer waits until the test lets it through. */
function held<Answer>(read: () => Promise<Answer>) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  return {
    read: () => gate.then(read),
    release: async () => {
      release();
      await settled();
    },
  };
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

const RECEIPT: ReceiptView = {
  paymentId: "payment-1",
  receiptId: "receipt-1",
  receiptNumber: "RCP260101",
  status: "RECEIVED",
  customerId: "customer-1",
  receivedAt: "2026-11-05T10:24:00+07:00",
  currency: "USD",
  receivedMinor: 12_300,
  usdCents: 12_300,
  rate: null,
  methodName: "Cash",
  methodCode: "CASH",
  reference: null,
  payerNote: null,
  receivedBy: null,
  left: 0,
  lines: [],
  reprints: [],
  reprintCount: 0,
};

/** The lists that name the Customer and the Unit; a guest has no Unit. */
function dataOf(
  unit: string | null,
  extra: Partial<InvoicesData> = {},
): InvoicesData {
  return {
    invoices: [],
    names: new Map([["customer-1", "Test Tenant"]]),
    phones: new Map(),
    leaseUnits: new Map(),
    customerUnits: new Map(unit === null ? [] : [["customer-1", unit]]),
    customerLeases: new Map(),
    invoiceList: "read",
    leaseList: "read",
    customerList: "read",
    capabilities: [],
    ...extra,
  };
}

interface Lists {
  data: InvoicesData | null;
  namesFailed?: boolean;
  mayLeaseList?: boolean;
}

/** Opens the Receipt as the app does. An empty Property: the person may not read Units. */
async function open(
  buildings: BuildingsRead,
  units: UnitsRead = goodUnits,
  first: Lists = { data: dataOf("B101") },
  property = PROPERTY,
) {
  const buildingApi = { list: vi.fn(buildings) };
  const unitApi = { list: vi.fn(units) };
  const api = {
    receipt: () => Promise.resolve(RECEIPT),
    reprint: () => Promise.resolve(),
    reversePayment: () => Promise.resolve(),
  };
  const retryNames = () => undefined;
  const tree = (page: string, { data, namesFailed, mayLeaseList }: Lists) => (
    <BuildingChoiceProvider
      buildingApi={buildingApi}
      propertyId={property}
      refreshKey={page}
      unitApi={unitApi}
    >
      <ReceiptPage
        api={api}
        data={data}
        language="en"
        mayLeaseList={mayLeaseList}
        mayReprint
        namesFailed={namesFailed ?? false}
        onRetryNames={retryNames}
        paymentId="payment-1"
        propertyId={PROPERTY}
      />
    </BuildingChoiceProvider>
  );
  const view = render(tree("payments", first));
  await settled();
  return {
    /** Another page of the app reads the buildings again. */
    openPage: async (page: string) => {
      view.rerender(tree(page, first));
      await settled();
    },
    /** The lists of the Payments page were read again. */
    lists: async (next: Lists) => {
      view.rerender(tree("payments", next));
      await settled();
    },
    reads: () =>
      `buildings ${String(buildingApi.list.mock.calls.length)}, Units ${String(unitApi.list.mock.calls.length)}`,
  };
}

/** A device that keeps the good list of buildings, as after a visit; then a new start. */
async function visitBefore() {
  window.localStorage.clear();
  await open(good);
  cleanup();
}

const LOADING = "Loading…";
const BUILDING_FAILED =
  "The building could not be loaded, so its name and address are not on the Receipt. Press Retry before you print.";
const WITHOUT = "no building";
const NAMED = "Building Two, Made-up street of Building Two";

const looks = (
  buttons: "on" | "off",
  paper: string,
  words: string,
  retry = false,
) =>
  `Print ${buttons}, Reprint ${buttons}; on the paper: ${paper}; the page says: ${words}${retry ? " [Retry]" : ""}`;
const COMPLETE = looks("on", NAMED, "nothing");
const WAITS = looks("off", WITHOUT, LOADING);
const FAILED = looks("on", WITHOUT, BUILDING_FAILED, true);
const NOTHING_NEW = looks("on", WITHOUT, "nothing");

/** The buttons, the building on the paper, and what the page says, in one line. */
function receiptNow(): string {
  const button = (name: string) => {
    const found = screen.queryByRole<HTMLButtonElement>("button", { name });
    return found === null ? "not there" : found.disabled ? "off" : "on";
  };
  const paper = [...document.querySelectorAll(".biz .bld")].map(
    (line) => line.textContent,
  );
  // The lasting note "One Receipt per payment" is left out.
  const words = [
    ...document.querySelectorAll('p[role="status"], .ui-notice'),
  ].flatMap((place) => {
    const text = (place.querySelector("p") ?? place).textContent.trim();
    if (text === pyt("en", "rc_one")) return [];
    return [
      `${text}${place.querySelector("button") === null ? "" : " [Retry]"}`,
    ];
  });
  return `Print ${button("Print Receipt")}, Reprint ${button("Reprint")}; on the paper: ${paper.join(", ") || WITHOUT}; the page says: ${words.join(" and ") || "nothing"}`;
}

function receiptIs(state: string, wanted: string, fault: string) {
  const found = receiptNow();
  expect
    .soft(found, `${fault} (${state}); expected "${wanted}"; found "${found}"`)
    .toBe(wanted);
}

const SILENT =
  "The building could not be loaded and the Receipt prints without its name and address, with no notice";
const TOO_EARLY =
  "The building is still being read and the Receipt can be printed without its name and address";
const CHANGED = "The Receipt is not as it was before";
const INCOMPLETE = "The Receipt is not complete after the building was read";

/** Presses Retry as a person does; false when there is none. */
async function pressRetry(): Promise<boolean> {
  const retry = screen.queryByRole("button", { name: "Retry" });
  if (retry === null) return false;
  retry.focus();
  fireEvent.click(retry);
  await settled();
  return true;
}

describe("The building on the Receipt (task T110)", () => {
  it("TEST-FE-3017 (UX-45, UI-012, UI-014, DL-250) with two or more buildings the Receipt says Loading and does not print while the building of its Unit is read; when the buildings or the Units could not be loaded it prints, and a notice with Retry says that the name and address of the building are missing; a missing name or Unit is said first; for a guest without a Unit, a person who may not read Units and a business with one building nothing changes", async () => {
    // ---- the list of buildings is slow after a reload, then it answers ----
    await visitBefore();
    const slow = held(() => good(PROPERTY));
    await open(slow.read);
    receiptIs("the list of buildings is read", WAITS, TOO_EARLY);
    await slow.release();
    receiptIs("the list of buildings was read", COMPLETE, INCOMPLETE);
    cleanup();

    // ---- the Units are slow ----
    const slowUnits = held(() => goodUnits(PROPERTY));
    await open(good, slowUnits.read);
    receiptIs("the Units are read", WAITS, TOO_EARLY);
    await slowUnits.release();
    receiptIs("the Units were read", COMPLETE, INCOMPLETE);
    cleanup();

    // ---- the list, the Units, or both fail; Retry fails, then it works ----
    for (const [what, listFails, unitsFail] of [
      ["the list of buildings", true, false],
      ["the Units", false, true],
      ["the list of buildings and the Units", true, true],
    ] as const) {
      await visitBefore();
      const again = held(() => (listFails ? broken() : good(PROPERTY)));
      const last = held(() => good(PROPERTY));
      const unitsAgain = held(() =>
        unitsFail ? broken() : goodUnits(PROPERTY),
      );
      const unitsLast = held(() => goodUnits(PROPERTY));
      await open(
        listFails
          ? vi
              .fn<BuildingsRead>()
              .mockImplementationOnce(broken)
              .mockImplementationOnce(again.read)
              .mockImplementation(last.read)
          : good,
        unitsFail
          ? vi
              .fn<UnitsRead>()
              .mockImplementationOnce(broken)
              .mockImplementationOnce(unitsAgain.read)
              .mockImplementation(unitsLast.read)
          : goodUnits,
      );
      receiptIs(`${what} failed`, FAILED, SILENT);
      if (await pressRetry()) {
        receiptIs(`Retry reads ${what}`, WAITS, TOO_EARLY);
        await again.release();
        await unitsAgain.release();
        receiptIs(`Retry of ${what} failed`, FAILED, SILENT);
        if (await pressRetry()) {
          await last.release();
          await unitsLast.release();
          receiptIs(`Retry read ${what}`, COMPLETE, INCOMPLETE);
        }
      }
      cleanup();
    }

    // ---- in one visit a later read that fails takes nothing away, as today ----
    const later = held(broken);
    const app = await open(
      vi
        .fn<BuildingsRead>()
        .mockImplementationOnce(good)
        .mockImplementation(later.read),
    );
    receiptIs("the list of buildings was read", COMPLETE, INCOMPLETE);
    await app.openPage("invoices");
    receiptIs("the list is read again in one visit", COMPLETE, CHANGED);
    await later.release();
    receiptIs("the list failed later in one visit", COMPLETE, CHANGED);
    cleanup();

    // ---- a later read fails, and the old list does not have the building of the Unit ----
    const newer = held(() => good(PROPERTY));
    const old = await open(
      vi
        .fn<BuildingsRead>()
        .mockImplementationOnce(() =>
          Promise.resolve({ items: [ONE, THREE], can_manage: false }),
        )
        .mockImplementationOnce(broken)
        .mockImplementation(newer.read),
    );
    await old.openPage("invoices");
    receiptIs(
      "the list failed later, and the old list does not have Building Two",
      FAILED,
      SILENT,
    );
    if (await pressRetry()) {
      receiptIs(
        "Retry reads the list, and the old list does not have Building Two",
        WAITS,
        TOO_EARLY,
      );
      await newer.release();
      receiptIs("Retry read the list with Building Two", COMPLETE, INCOMPLETE);
    }
    cleanup();

    // ---- everything was read, and the Unit is not in the list of Units, as today ----
    await open(good, goodUnits, { data: dataOf("X900") });
    receiptIs("the Unit is not in the list of Units", NOTHING_NEW, CHANGED);
    cleanup();

    // ---- a parking space is never in the list of Units: after a good read no notice stays ----
    for (const [state, before] of [
      ["the first read of the list failed", [broken]],
      ["a later read of the list failed", [good, broken]],
    ] as const) {
      await visitBefore();
      const reads = vi.fn<BuildingsRead>(good);
      for (const read of before) reads.mockImplementationOnce(read);
      const parking = await open(reads, goodUnits, { data: dataOf("P900") });
      if (before.length > 1) await parking.openPage("invoices");
      // Without a notice there is no Retry on the page; then another page reads the list again.
      if (!(await pressRetry())) await parking.openPage("leases");
      receiptIs(
        `a parking space, ${state}, and then the list was read`,
        NOTHING_NEW,
        "The Receipt of a parking space keeps a notice after a good read",
      );
      expect
        .soft(
          reads.mock.calls.length,
          `The reads of the buildings for a parking space (${state})`,
        )
        .toBe(before.length + 1);
      cleanup();
    }

    // ---- a missing name or Unit is said first, and only one thing is said at a time ----
    await visitBefore();
    let page = await open(broken, goodUnits, { data: null, namesFailed: true });
    receiptIs(
      "the names and the list of buildings failed",
      looks("off", WITHOUT, pyt("en", "rc_names_failed"), true),
      CHANGED,
    );
    await page.lists({ data: null });
    receiptIs("the names are read, and the list failed", WAITS, CHANGED);
    await page.lists({ data: dataOf("B101") });
    receiptIs("the names were read, and the list failed", FAILED, SILENT);
    cleanup();

    page = await open(broken, goodUnits, {
      data: dataOf(null, { leaseList: "failed" }),
      namesFailed: true,
    });
    receiptIs(
      "the Leases and the list of buildings failed",
      looks("on", WITHOUT, pyt("en", "rc_unit_failed"), true),
      CHANGED,
    );
    cleanup();

    page = await open(broken, goodUnits, {
      data: dataOf(null, { leaseList: "no_right" }),
      mayLeaseList: false,
    });
    receiptIs(
      "the person may not read Leases, and the list of buildings failed",
      looks("on", WITHOUT, pyt("en", "rc_no_leases")),
      CHANGED,
    );
    cleanup();

    // ---- a guest without a Unit: no building is missing ----
    for (const [state, buildings, units] of [
      ["the list of buildings is read", held(broken).read, goodUnits],
      ["the list of buildings failed", broken, goodUnits],
      ["the Units failed", good, broken],
      ["everything was read", good, goodUnits],
    ] as const) {
      await open(buildings, units, { data: dataOf(null) });
      receiptIs(`a guest without a Unit, ${state}`, NOTHING_NEW, CHANGED);
      cleanup();
    }

    // ---- no right to read Units: nothing is read, and Print works ----
    page = await open(broken, broken, { data: dataOf("B101") }, "");
    receiptIs("the person may not read Units", NOTHING_NEW, CHANGED);
    expect
      .soft(page.reads(), "The reads for a person who may not read Units")
      .toBe("buildings 0, Units 0");
    cleanup();

    // ---- one building, as today: no wait, no notice and no more reads ----
    for (const [state, buildings] of [
      ["the list of buildings is read", held(() => single(PROPERTY)).read],
      ["the list of buildings was read", single],
      ["the list of buildings failed", broken],
    ] as const) {
      window.localStorage.clear();
      page = await open(buildings, goodUnits, { data: dataOf("U101") });
      receiptIs(`a business with one building, ${state}`, NOTHING_NEW, CHANGED);
      expect
        .soft(
          page.reads(),
          `The reads of a business with one building (${state})`,
        )
        .toBe("buildings 1, Units 0");
      cleanup();
    }
  });
});
