// UI v81 round 2: Property › Inspections. TEST-FE-1914; owner 16/11/2026 list: TEST-FE-2215.
// DL-340 (owner 04/12/2026, "Full redesign"): the To do, Done and Unit checks tabs, the Due list
// and Start inspection. TEST-FE-2600 to TEST-FE-2605.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type JointApi,
  JointError,
  type JointInspection,
  type JointRow,
} from "../joint/jointClient";
import {
  type InspectionLeaseRow,
  type ProblemsApi,
  ProblemsError,
  type PropertyInspections,
} from "../problems/problemsClient";
import { dueList, shortDay } from "./due";
import { InspectionsPage } from "./InspectionsPage";

beforeEach(() => {
  window.location.hash = "#/inspections";
});

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

const RECORD = new Set(["units.read", "joint_inspections.record"]);
const READ_ONLY = new Set(["units.read"]);

const LIST: PropertyInspections = {
  as_of: "2026-11-16",
  move_outs: [
    {
      inspection_id: "i-1",
      lease_id: "l-1",
      lease_number: "U101L0026",
      unit_id: "u-101",
      unit_number: "U101",
      tenant_name: "Sok Dara",
      inspection_date: "2026-11-03",
      findings: 2,
    },
  ],
  unit_checks: [
    {
      check_id: "c-1",
      unit_id: "u-203",
      unit_number: "U203",
      check_date: "2026-11-10",
      kind: "REGULAR",
      findings: 2,
      checked_by_en: "Son Sokhen",
      checked_by_km: "សន សុខខេន",
      reports: [
        { report_id: "r-1", report_number: "UP260004" },
        { report_id: "r-2", report_number: "UP260005" },
      ],
    },
    {
      check_id: "c-2",
      unit_id: "u-305",
      unit_number: "U305",
      check_date: "2026-11-08",
      kind: "AFTER_REPAIR",
      findings: 0,
      checked_by_en: "Son Sokhen",
      checked_by_km: null,
      reports: [],
    },
  ],
  leases: [],
};

function lease(extra: Partial<InspectionLeaseRow>): InspectionLeaseRow {
  return {
    lease_id: "lease-1",
    lease_number: "U101L0001",
    status: "SIGNED",
    unit_id: "u-101",
    unit_number: "U101",
    tenant_name: "Sok Dara",
    start_date: "2026-01-01",
    move_out_date: "2026-12-31",
    renewal: false,
    renewed: false,
    move_in: null,
    move_out: null,
    ...extra,
  };
}

// Friday 04/12/2026 in Phnom Penh.
const TODAY = "2026-12-04";
const LEASES: InspectionLeaseRow[] = [
  // Move-in two days ago with no inspection: late.
  lease({
    lease_id: "l-108",
    lease_number: "U108L0003",
    unit_number: "U108",
    tenant_name: "Keo Dara",
    start_date: "2026-12-02",
    move_out_date: "2027-12-01",
  }),
  // Ends today; its move-in inspection was done long ago.
  lease({
    lease_id: "l-210",
    lease_number: "U210L0001",
    unit_number: "U210",
    tenant_name: "Lim Vanna",
    start_date: "2025-12-05",
    move_out_date: "2026-12-04",
    move_in: {
      inspection_id: "ji-old",
      inspection_number: "JI250001",
      status: "DONE",
    },
  }),
  // Starts today.
  lease({
    lease_id: "l-402",
    lease_number: "U402L0002",
    unit_number: "U402",
    tenant_name: "Sok Chan",
    start_date: "2026-12-04",
    move_out_date: "2027-12-03",
  }),
  // Ended early: the termination day is in three days.
  lease({
    lease_id: "l-104",
    lease_number: "U104L0004",
    status: "TERMINATED",
    unit_number: "U104",
    tenant_name: "Yon Dane",
    start_date: "2026-01-01",
    move_out_date: "2026-12-07",
  }),
  // A renewal: the tenant already lives there, no move-in inspection.
  lease({
    lease_id: "l-305r",
    lease_number: "U305L0013",
    unit_number: "U305",
    tenant_name: "Chan Sophea",
    start_date: "2026-12-03",
    move_out_date: "2027-12-02",
    renewal: true,
  }),
  // Renewed: the tenant stays, no move-out inspection.
  lease({
    lease_id: "l-501",
    unit_number: "U501",
    start_date: "2025-12-06",
    move_out_date: "2026-12-05",
    renewed: true,
    move_in: {
      inspection_id: "ji-501",
      inspection_number: "JI250002",
      status: "DONE",
    },
  }),
  // Started 14 days ago: out of the 7-day window.
  lease({
    lease_id: "l-601",
    unit_number: "U601",
    start_date: "2026-11-20",
    move_out_date: "2027-11-19",
  }),
  // Its move-out is already a Draft: listed under Continue, not Due.
  lease({
    lease_id: "l-305",
    lease_number: "U305L0012",
    unit_number: "U305",
    tenant_name: "Chan Sophea",
    start_date: "2025-12-03",
    move_out_date: "2026-12-04",
    move_in: {
      inspection_id: "ji-0",
      inspection_number: "JI250003",
      status: "DONE",
    },
    move_out: {
      inspection_id: "ji-4",
      inspection_number: "JI260004",
      status: "DRAFT",
    },
  }),
];

function row(extra: Partial<JointRow> = {}): JointRow {
  return {
    inspection_id: "ji-4",
    inspection_number: "JI260004",
    kind: "MOVE_OUT",
    status: "DRAFT",
    inspection_date: TODAY,
    lease_id: "l-305",
    lease_number: "U305L0012",
    unit_id: "u-305",
    unit_number: "U305",
    tenant_name: "Chan Sophea",
    problems: 0,
    new_problems: null,
    marked: 8,
    lines: 13,
    replaces_number: null,
    replaced_by_number: null,
    done_at: null,
    ...extra,
  };
}

function apiWith(inspections: ProblemsApi["inspections"]): ProblemsApi {
  return { inspections } as unknown as ProblemsApi;
}

function jointWith(
  rows: JointRow[] | (() => Promise<JointRow[]>) = [],
): JointApi {
  return {
    list: vi.fn(
      typeof rows === "function" ? rows : () => Promise.resolve(rows),
    ),
    start: vi.fn(() =>
      Promise.resolve({ inspection_id: "ji-new" } as JointInspection),
    ),
    // The new inspection's form opens after Start; it is not read here.
    get: vi.fn(() => new Promise<JointInspection>(() => undefined)),
  } as unknown as JointApi;
}

function page(
  jointApi: JointApi,
  capabilities: ReadonlySet<string> = RECORD,
  leases: InspectionLeaseRow[] = LEASES,
) {
  render(
    <InspectionsPage
      api={apiWith(() =>
        Promise.resolve({
          as_of: TODAY,
          move_outs: [],
          unit_checks: [],
          leases,
        }),
      )}
      capabilities={capabilities}
      jointApi={jointApi}
      language="en"
      propertyId="property-1"
    />,
  );
}

describe("Inspections", () => {
  it("TEST-FE-1914 with nothing recorded yet, says where move-out inspections and Unit checks come from", async () => {
    const inspections = vi.fn(() =>
      Promise.resolve({
        as_of: "2026-11-16",
        move_outs: [],
        unit_checks: [],
        leases: [],
      }),
    );
    render(
      <InspectionsPage
        api={apiWith(inspections)}
        jointApi={jointWith()}
        language="en"
        propertyId="property-1"
      />,
    );
    expect(await screen.findByText("Nothing to do now")).toBeInTheDocument();
    expect(screen.getByText("Nothing due this week")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /Done/ }));
    expect(screen.getByText("No finished inspection yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /Unit checks/ }));
    expect(
      screen.getByText("Staff send Unit checks from the Telegram Staff bot."),
    ).toBeInTheDocument();
    expect(inspections).toHaveBeenCalledWith("property-1");
    // Property fix 5 (owner 14/11/2026): no build-step notes for staff.
    expect(screen.queryByText(/V1\.2|not list inspections yet/)).toBeNull();
    cleanup();
    render(
      <InspectionsPage
        api={apiWith(() => Promise.reject(new ProblemsError(403)))}
        jointApi={jointWith()}
        language="km"
        propertyId="property-1"
      />,
    );
    expect(
      await screen.findByText(
        "អ្នកត្រូវមានសិទ្ធិ អានបន្ទប់ ដើម្បីមើលការត្រួតពិនិត្យ។",
      ),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2215 (owner 16/11/2026) lists the older move-out inspections and the Staff bot's Unit checks with links to the Unit, the Move-out page and each Problem report; a page that is not on screen reads nothing", async () => {
    const inspections = vi.fn(() => Promise.resolve(LIST));
    const { rerender } = render(
      <InspectionsPage
        active={false}
        api={apiWith(inspections)}
        jointApi={jointWith()}
        language="en"
        propertyId="property-1"
      />,
    );
    expect(inspections).not.toHaveBeenCalled();
    rerender(
      <InspectionsPage
        active
        api={apiWith(inspections)}
        jointApi={jointWith()}
        language="en"
        propertyId="property-1"
      />,
    );
    fireEvent.click(await screen.findByRole("tab", { name: /Done/ }));
    // DL-340 review fix 5: the old list says what it is and comes last.
    const older = screen.getByRole("region", {
      name: "Older move-out inspections (before Joint Inspections) 1",
    });
    const one = within(older).getByRole("listitem");
    expect(within(one).getByText(/03\/11/)).toBeInTheDocument();
    expect(
      within(one).getByText("Sok Dara · U101L0026 · Findings: 2"),
    ).toBeInTheDocument();
    expect(
      within(one).getByRole("link", { name: "U101" }).getAttribute("href"),
    ).toBe("#/units/u-101");
    expect(
      within(one)
        .getByRole("link", { name: "Open U101L0026" })
        .getAttribute("href"),
    ).toBe("#/moveout/l-1");

    fireEvent.click(screen.getByRole("tab", { name: /Unit checks/ }));
    const checks = screen.getByRole("region", { name: "Unit checks 2" });
    const [regular, after] = within(checks).getAllByRole("listitem");
    if (regular === undefined || after === undefined) throw new Error("rows");
    expect(within(regular).getByText(/Regular check/)).toBeInTheDocument();
    expect(
      within(regular).getByText("Checked by Son Sokhen"),
    ).toBeInTheDocument();
    expect(
      within(regular)
        .getByRole("link", { name: "UP260005" })
        .getAttribute("href"),
    ).toBe("#/problems/pr%3Ar-2");
    expect(within(after).getByText(/After repair/)).toBeInTheDocument();
    expect(within(after).getByText("All good")).toBeInTheDocument();
  });

  it("TEST-FE-2600 (DL-340) a Lease is due from 7 days before to 7 days after it starts or ends, without renewals and without one already started", () => {
    const due = dueList(LEASES, TODAY);
    expect(
      due.map((item) => [item.lease.unit_number, item.kind, item.when]),
    ).toEqual([
      ["U108", "MOVE_IN", "late"],
      ["U210", "MOVE_OUT", "today"],
      ["U402", "MOVE_IN", "today"],
      ["U104", "MOVE_OUT", "soon"],
    ]);
    // A day just inside and just outside the window.
    expect(
      dueList([lease({ start_date: "2026-11-27" })], TODAY).map(
        (item) => item.when,
      ),
    ).toEqual(["late"]);
    expect(dueList([lease({ start_date: "2026-11-26" })], TODAY)).toEqual([]);
    expect(dueList([lease({ start_date: "2026-12-12" })], TODAY)).toEqual([]);
    expect(shortDay("en", "2026-12-02")).toBe("Wed 02/12");
    expect(shortDay("km", "2026-12-07")).toBe("ច័ន្ទ 07/12");
  });

  it("TEST-FE-2601 (DL-340) opens on To do: the summary, the Draft to continue with its progress, and the due Leases with Start, which opens the new inspection", async () => {
    const jointApi = jointWith([row()]);
    page(jointApi);
    expect(
      await screen.findByText("1 late · 2 today · 1 this week · 1 in progress"),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /To do/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const going = screen.getByRole("region", { name: "Continue 1" });
    expect(within(going).getByText("U305 · Move-out")).toBeInTheDocument();
    expect(
      within(going).getByRole("progressbar", { name: "8 of 13 lines marked" }),
    ).toHaveAttribute("aria-valuenow", "8");
    const due = screen.getByRole("region", { name: "Due 4" });
    const [first, second] = within(due).getAllByRole("listitem");
    if (first === undefined || second === undefined) throw new Error("rows");
    expect(within(first).getByText("Late")).toBeInTheDocument();
    expect(
      within(first).getByText("Keo Dara · Lease starts 02/12/2026 · U108L0003"),
    ).toBeInTheDocument();
    expect(within(second).getByText("Today")).toBeInTheDocument();
    fireEvent.click(
      within(due).getByRole("button", { name: "Start U108 · Move-in" }),
    );
    await waitFor(() => {
      expect(jointApi.start).toHaveBeenCalledWith("property-1", {
        lease_id: "l-108",
        kind: "MOVE_IN",
      });
    });
    await waitFor(() => {
      expect(window.location.hash).toBe("#/inspections/ji%3Aji-new");
    });
  });

  it("TEST-FE-2602 (DL-340) a refused start says why; a role that cannot record sees the lists without Start", async () => {
    const jointApi = jointWith([row()]);
    vi.mocked(jointApi.start).mockRejectedValueOnce(
      new JointError(409, "This Lease is not signed."),
    );
    page(jointApi);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start U402 · Move-in" }),
    );
    expect(
      await screen.findByText("This Lease is not signed."),
    ).toBeInTheDocument();
    cleanup();
    page(jointWith([row()]), READ_ONLY);
    const due = await screen.findByRole("region", { name: "Due 4" });
    expect(within(due).queryByRole("button", { name: /Start/ })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Start inspection" }),
    ).toBeNull();
    expect(
      screen.getByRole("link", { name: "Open JI260004" }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2603 (DL-340) Start inspection finds the Lease by Unit or tenant, starts what is not done yet and goes on with a Draft", async () => {
    const jointApi = jointWith([row()]);
    page(jointApi);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start inspection" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Start an inspection" });
    fireEvent.change(within(dialog).getByLabelText("Unit or tenant"), {
      target: { value: "u305" },
    });
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(2);
    expect(
      within(dialog).getByRole("link", { name: "Go on with JI260004" }),
    ).toHaveAttribute("href", "#/inspections/ji%3Aji-4");
    fireEvent.change(within(dialog).getByLabelText("Unit or tenant"), {
      target: { value: "lim" },
    });
    // Its move-in is done, so only Move-out can start.
    expect(
      within(dialog).queryByRole("button", { name: "Move-in U210" }),
    ).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Unit or tenant"), {
      target: { value: "nobody" },
    });
    expect(
      within(dialog).getByText(
        "No Lease matches. Only signed Leases can be inspected.",
      ),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Unit or tenant"), {
      target: { value: "lim" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Move-out U210" }),
    );
    await waitFor(() => {
      expect(jointApi.start).toHaveBeenCalledWith("property-1", {
        lease_id: "l-210",
        kind: "MOVE_OUT",
      });
    });
  });

  it("TEST-FE-2604 (DL-340) a long Due list shows 5 first, and Done recently leads to all done inspections", async () => {
    const many = Array.from({ length: 7 }, (_, index) =>
      lease({
        lease_id: `l-${String(index)}`,
        unit_number: `U${String(200 + index)}`,
        start_date: "2026-12-05",
        move_out_date: "2027-12-04",
      }),
    );
    const done = row({
      inspection_id: "ji-9",
      inspection_number: "JI260009",
      status: "DONE",
      kind: "MOVE_IN",
      problems: 3,
      done_at: "2026-12-03T03:00:00Z",
    });
    page(jointWith([done]), RECORD, many);
    const due = await screen.findByRole("region", { name: "Due 7" });
    expect(within(due).getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(within(due).getByRole("button", { name: "Show 2 more" }));
    expect(within(due).getAllByRole("listitem")).toHaveLength(7);
    const recent = screen.getByRole("region", { name: "Done recently 1" });
    expect(
      within(recent).getByText("Chan Sophea · JI260009 · Problems: 3"),
    ).toBeInTheDocument();
    fireEvent.click(
      within(recent).getByRole("button", { name: "All done inspections" }),
    );
    expect(screen.getByRole("tab", { name: /Done/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("TEST-FE-2605 (DL-340) one message when the page cannot be read, with Try again, and no tabs until it is", async () => {
    let fail = true;
    const jointApi = jointWith(() =>
      fail ? Promise.reject(new JointError(null)) : Promise.resolve([]),
    );
    page(jointApi);
    expect(
      await screen.findByText("The inspections could not be loaded."),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.queryByRole("tablist")).toBeNull();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("tablist")).toBeInTheDocument();
    cleanup();
    page(jointWith(() => Promise.reject(new JointError(403))));
    expect(
      await screen.findByText(
        "You need the right Read Units to see inspections.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
