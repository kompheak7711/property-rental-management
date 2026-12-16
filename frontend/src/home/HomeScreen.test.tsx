// DL-256 (parking step 5a), DL-388: the Vacant parking card. TEST-FE-2352, TEST-FE-2820.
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
  type HomePage,
  ReportsNotAllowedError,
  ReportsUnavailableError,
  type TodoItem,
} from "../reportsClient";
import { hashForPage } from "../shell/navigation";
import { HomeScreen, partsText, readingsMissing } from "./HomeScreen";

afterEach(() => {
  cleanup();
});

const PAGE: HomePage = {
  as_of: "2026-11-03T03:30:00Z",
  business_date: "2026-11-03",
  timezone: "Asia/Phnom_Penh",
  sections: [
    "units",
    "invoices",
    "payments",
    "leases",
    "approvals",
    "readings",
    "letters",
  ],
  cards: {
    units_occupied: { occupied: 21, reserved: 1, vacant: 1, total: 23 },
    pending_payment: { amount_usd_cents: 609_125, invoice_count: 33 },
    overdue: { amount_usd_cents: 65_120, invoice_count: 3 },
    paid_this_month: {
      billed_usd_cents: 911_125,
      billed_paid_usd_cents: 371_620,
      invoice_count: 41,
      received_usd_cents: 400_000,
      payment_count: 12,
    },
    lease_renewal: { count: 2, end_on_or_before: "2027-01-02" },
    waiting_for_approval: {
      count: 1,
      money_out_usd_cents: 500,
      money_out_count: 1,
    },
    meter_readings_missing: { count: 15, reading_date: "2026-11-24" },
    letters_due: { count: 1, day_20: 1, day_30: 0 },
    // UI v81 round 4
    birthdays: { count: 3, from: "2026-11-03", to: "2026-11-10" },
    paid_on_time: { on_time: 95, invoice_count: 120 },
  },
  todo: [
    {
      kind: "overdue_initial_rent",
      date: "2026-10-05",
      group: "overdue",
      invoice_id: "inv-6",
      invoice_number: "INV260006",
      unit_number: "U201",
      customer_name: "Ouk Chanthy",
      balance_usd_cents: 21_000,
    },
    {
      kind: "letter_day_20",
      date: "2026-10-20",
      group: "overdue",
      invoice_number: "INV260006",
      unit_number: "U201",
      customer_name: "Ouk Chanthy",
    },
    {
      kind: "draft_waiting",
      date: "2026-11-02",
      group: "overdue",
      draft_id: "d-1",
      draft_kind: "REFUND",
    },
    {
      kind: "deposit_decision",
      date: "2026-11-01",
      group: "overdue",
      reservation_id: "res-305",
      unit_number: "U305",
      customer_name: "Long Sreyneang",
    },
    {
      kind: "reservation_expiring",
      date: "2026-11-05",
      group: "this_week",
      reservation_id: "res-406",
      unit_number: "U406",
      customer_name: "Tep Sreymom",
    },
    {
      kind: "lease_ending",
      date: "2026-12-31",
      group: "later",
      lease_id: "lease-204",
      unit_number: "U204",
      customer_name: "Lim Dara",
    },
    {
      kind: "refund_due",
      date: "2027-01-07",
      group: "later",
      lease_id: "lease-110",
      unit_number: "U110",
      customer_name: "Sok Mean",
      held_usd_cents: 40_000,
    },
  ],
  todo_counts: { overdue: 4, today: 0, this_week: 1, later: 2 },
  jobs: {
    last_billing_at: "2026-10-24T23:00:00Z",
    rate_updated_at: "2026-11-03T01:00:00Z",
    next_billing_date: "2026-11-25",
  },
};

function show(
  home: () => Promise<HomePage>,
  {
    capabilities = null as ReadonlySet<string> | null,
    language = "en" as "en" | "km",
  } = {},
) {
  const api = { home: vi.fn(home) };
  const view = render(
    <HomeScreen
      active
      capabilities={capabilities}
      homeApi={api}
      language={language}
      propertyId="property-1"
    />,
  );
  return { api, view };
}

const card = (name: RegExp) => {
  const link = screen
    .getAllByRole("link")
    .find((element) => name.test(element.textContent));
  if (link === undefined) throw new Error(`no card ${String(name)}`);
  return link;
};

describe("Home", () => {
  it("TEST-FE-928 shows the cards in the DL-388 order with their notes and links, and the head buttons", async () => {
    const { api } = show(() => Promise.resolve(PAGE));
    expect(await screen.findByText("Vacant Units")).toBeTruthy();
    expect(api.home).toHaveBeenCalledWith("property-1");
    // UI v81 round 4 (owner 08/11/2026): no line under the title any more.
    expect(screen.queryByText(/As of 10:30/)).toBeNull();

    const labels = Array.from(
      document.querySelectorAll(".ui-home-kpi .ui-kpi-label"),
    ).map((element) => element.textContent);
    // Owner 12/11/2026: Vacant Units takes the place of Occupancy and there is no Paid on time
    // card. DL-388: the cards are in the DL-388 order; the cards from other reads are in
    // TEST-FE-1931 and TEST-FE-2781.
    expect(labels).toEqual([
      "Unpaid",
      "Paid this month",
      "Overdue",
      "Leases ending soon",
      "Notices due",
      "Vacant Units",
      "Missing readings",
      "Approvals",
      "Birthdays",
    ]);
    expect(screen.queryByText("Paid on time")).toBeNull();
    expect(screen.queryByText("Occupancy")).toBeNull();
    expect(card(/Birthdays/).textContent).toContain("3Today to 10/11/2026");
    // UI v81 round 11: each card opens the part of the page that it counts (TEST-FE-1942).
    expect(card(/Birthdays/).getAttribute("href")).toBe(
      "#/customers?show=birthdays",
    );
    // Only the vacant Units are counted; the note says how many Units there are.
    expect(card(/Vacant Units/).textContent).toBe(
      "Vacant Units123 Units · 1 reserved",
    );
    expect(card(/Vacant Units/).getAttribute("href")).toBe(
      "#/units?show=vacant",
    );
    // Owner 14/11/2026: a card has a note only when it tells something the number does not.
    expect(card(/Approvals/).textContent).toBe(
      "Approvals1Refunds pending $5.00",
    );
    expect(card(/^Unpaid/).textContent).toBe("Unpaid$6,091.25");
    // Paid this month is the money received this month (owner 16/11/2026); no note, no bar.
    expect(card(/Paid this month/).textContent).toBe(
      "Paid this month$4,000.00",
    );
    expect(document.querySelector(".ui-home-meter")).toBeNull();
    expect(card(/Overdue/).getAttribute("href")).toBe(
      "#/invoices?show=overdue",
    );
    expect(card(/Leases ending soon/).textContent).toContain(
      "End before 02/01/2027",
    );
    expect(card(/Approvals/).getAttribute("href")).toBe("#/approvals");
    // The business date (03/11) is before the Reading day (24/11): nothing is missing yet.
    expect(card(/Missing readings/).textContent).toBe("Missing readings0");
    expect(card(/Missing readings/)).toHaveClass("none");
    expect(card(/Notices due/).getAttribute("href")).toBe("#/letters?show=due");
    expect(
      screen.getByText(
        "Rent and Utility Invoices made on 25/10/2026 06:00 · ABA exchange rate updated on 03/11/2026 08:00 · Next Invoices: 25/11/2026",
      ),
    ).toBeTruthy();

    expect(
      screen
        .getByRole("link", { name: "Receive payment" })
        .getAttribute("href"),
    ).toBe("#/payments/receive");
    expect(
      screen
        .getByRole("link", { name: "Enter meter readings" })
        .getAttribute("href"),
    ).toBe("#/utilities");
  });

  it("TEST-FE-1912 (UI v81 round 2, DL-388) adds the Viewing requests waiting card and the Problem reports card in the DL-388 order, for a person who may read them", async () => {
    const problemsApi = {
      summary: vi.fn().mockResolvedValue({
        open: 4,
        urgent: 1,
        late: 0,
        costs_to_check: [],
      }),
    };
    const visitsApi = {
      visitRequests: vi.fn().mockResolvedValue({
        today: "2026-11-03",
        requests: [
          { status: "NEW", late: true, visit_local: null },
          { status: "NEW", late: false, visit_local: "2026-11-05T10:00" },
          { status: "CONTACTED", late: false, visit_local: "2026-11-07T15:00" },
          { status: "CLOSED", late: false, visit_local: "2026-10-20T15:00" },
        ],
      }),
    };
    render(
      <HomeScreen
        active
        capabilities={
          new Set([
            "reports.home",
            "problem_reports.read",
            "visit_requests.read",
          ])
        }
        homeApi={{ home: vi.fn(() => Promise.resolve(PAGE)) }}
        language="en"
        problemsApi={problemsApi as never}
        propertyId="property-1"
        visitsApi={visitsApi}
      />,
    );
    expect(await screen.findByText("Viewing requests")).toBeTruthy();
    expect(visitsApi.visitRequests).toHaveBeenCalledWith("property-1");
    const labels = () =>
      Array.from(document.querySelectorAll(".ui-home-kpi .ui-kpi-label")).map(
        (element) => element.textContent,
      );
    // DL-388: Viewing requests is the fourth card, after the three money cards; Problem
    // reports sits after Vacant Units and before Missing readings.
    await waitFor(() => {
      expect(labels()).toEqual([
        "Unpaid",
        "Paid this month",
        "Overdue",
        "Viewing requests",
        "Leases ending soon",
        "Notices due",
        "Vacant Units",
        "Problem reports",
        "Missing readings",
        "Approvals",
        "Birthdays",
      ]);
    });
    const visits = card(/Viewing requests/);
    expect(visits.textContent).toContain("21 late · 2 visits this week");
    expect(visits.getAttribute("href")).toBe("#/visitreqs?show=waiting");
    expect(visits.className).toContain("err");
  });

  it("TEST-FE-929 shows the Tasks as four cards with a count and a line each, Overdue open at first (red when above 0), one list at a time (a wait that began earlier is for today; dates, late or ago words and a named link per row), and keeps the chosen card in the address", async () => {
    window.history.replaceState(null, "", "#/home");
    show(() => Promise.resolve(PAGE));
    const list = await screen.findByRole("region", { name: "Tasks" });
    // UI v81 round 4 (owner 08/11/2026): no summary line under "Tasks".
    expect(within(list).queryByText(/Do them from the top down/)).toBeNull();
    const taskCard = (name: RegExp) =>
      within(list).getByRole("button", { name });
    const titles = () =>
      within(list)
        .queryAllByRole("listitem")
        .map((row) => row.querySelector("b")?.textContent);

    expect(taskCard(/^Overdue/).textContent).toBe(
      "Overdue2Oldest: 29 days late",
    );
    expect(taskCard(/^Today/).textContent).toBe("Today2");
    expect(taskCard(/^This week/).textContent).toBe(
      "This week1Next: in 2 days",
    );
    expect(taskCard(/^Later/).textContent).toBe("Later2Next: in 58 days");
    expect(taskCard(/^Overdue/).className).toContain("err");
    expect(taskCard(/^Overdue/).getAttribute("aria-pressed")).toBe("true");
    expect(taskCard(/^Today/).getAttribute("aria-pressed")).toBe("false");

    // Overdue is open: its two rows, oldest first, each with a named link.
    const rows = within(list).getAllByRole("listitem");
    expect(titles()).toEqual([
      "INV260006: $210.00 not paid",
      "Rent notice due: U201",
    ]);
    expect(rows[0]?.textContent).toContain("Ouk Chanthy · U201 · Initial Rent");
    expect(rows[0]?.textContent).toContain("05/10/202629 days late");
    expect(
      within(list)
        .getByRole("link", {
          name: "Open Invoice: INV260006: $210.00 not paid",
        })
        .getAttribute("href"),
    ).toBe(hashForPage("invoices", "inv:inv-6"));
    expect(
      within(list)
        .getByRole("link", { name: "Open Notices: Rent notice due: U201" })
        .getAttribute("href"),
    ).toBe("#/letters");

    fireEvent.click(taskCard(/^Today/));
    expect(window.location.hash).toBe("#/home?tasks=today");
    expect(taskCard(/^Today/).getAttribute("aria-pressed")).toBe("true");
    expect(taskCard(/^Overdue/).getAttribute("aria-pressed")).toBe("false");
    expect(titles()).toEqual([
      "Refund pending approval",
      "Deposit pending a decision: U305",
    ]);
    const today = within(list).getAllByRole("listitem");
    expect(today[0]?.textContent).toContain("yesterday");
    expect(today[1]?.textContent).toContain("2 days ago");
    expect(
      within(list)
        .getByRole("link", {
          name: "Open Reservation: Deposit pending a decision: U305",
        })
        .getAttribute("href"),
    ).toBe("#/reservations/res-305");

    fireEvent.click(taskCard(/^This week/));
    expect(window.location.hash).toBe("#/home?tasks=week");
    expect(titles()).toEqual(["Reservation for U406 ends"]);
    expect(within(list).getByRole("listitem").textContent).toContain(
      "in 2 days",
    );

    fireEvent.click(taskCard(/^Later/));
    expect(window.location.hash).toBe("#/home?tasks=later");
    expect(titles()).toEqual([
      "Lease for U204 ends",
      "Deposit refund due: U110",
    ]);
    expect(within(list).getAllByRole("listitem")[1]?.textContent).toContain(
      "Sok Mean · $400.00 held",
    );
    expect(
      within(list)
        .getByRole("link", { name: "Open Lease: Lease for U204 ends" })
        .getAttribute("href"),
    ).toBe("#/leases/lease-204");

    // The same card again closes the list.
    fireEvent.click(taskCard(/^Later/));
    expect(window.location.hash).toBe("#/home");
    expect(taskCard(/^Later/).getAttribute("aria-pressed")).toBe("false");
    expect(titles()).toEqual([]);
    // Owner 14/11/2026: no help line under the Tasks.
    expect(screen.queryByText(/Tap a card to see its list/)).toBeNull();
  });

  it("TEST-FE-1915 the Tasks card named in the address opens at once (#/home?tasks=later); with nothing overdue no list is open and the Overdue count is not red", async () => {
    window.history.replaceState(null, "", "#/home?tasks=later");
    show(() => Promise.resolve(PAGE));
    const list = await screen.findByRole("region", { name: "Tasks" });
    expect(
      within(list)
        .getByRole("button", { name: /^Later/ })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((row) => row.querySelector("b")?.textContent),
    ).toEqual(["Lease for U204 ends", "Deposit refund due: U110"]);
    cleanup();

    window.history.replaceState(null, "", "#/home");
    show(() =>
      Promise.resolve({
        ...PAGE,
        todo: PAGE.todo.filter((item) => item.group !== "overdue"),
      }),
    );
    const quiet = await screen.findByRole("region", { name: "Tasks" });
    const overdue = within(quiet).getByRole("button", { name: /^Overdue/ });
    expect(overdue.textContent).toBe("Overdue0");
    expect(overdue.className).not.toContain("err");
    expect(overdue.getAttribute("aria-pressed")).toBe("false");
    expect(
      within(quiet).getByRole("button", { name: /^Today/ }).textContent,
    ).toBe("Today0");
    expect(within(quiet).queryAllByRole("listitem")).toHaveLength(0);
    expect(window.location.hash).toBe("#/home");
  });

  it("TEST-FE-930 shows only the cards the answer holds, leaves out unknown to-do kinds, empty groups say so, the jobs line says when no billing ran, and the head buttons follow the rights", async () => {
    show(
      () =>
        Promise.resolve({
          ...PAGE,
          sections: ["units", "readings"],
          cards: {
            units_occupied: { occupied: 0, reserved: 0, vacant: 0, total: 0 },
            meter_readings_missing: { count: 0, reading_date: "2026-11-24" },
          },
          // A kind this screen does not know yet is left out, not shown broken.
          todo: [
            {
              kind: "something_new" as TodoItem["kind"],
              date: "2026-11-03",
              group: "today",
            },
          ],
          todo_counts: { overdue: 0, today: 1, this_week: 0, later: 0 },
          jobs: { last_billing_at: null, next_billing_date: "2026-11-25" },
        }),
      { capabilities: new Set(["units.read", "utility.read"]) },
    );
    expect((await screen.findByText("Vacant Units")).closest("a")).toHaveClass(
      "none",
    );
    expect(document.querySelectorAll(".ui-home-kpi")).toHaveLength(2);
    expect(screen.queryByText("Unpaid")).toBeNull();
    // Owner 14/11/2026: an empty Tasks card has no "Nothing here" line.
    expect(screen.queryByText("Nothing overdue")).toBeNull();
    expect(screen.queryByText("Nothing here")).toBeNull();
    expect(screen.queryByText(/Do them from the top down/)).toBeNull();
    // The warning is a slim bar under the title, before the cards (owner 14/11/2026).
    const jobs = screen.getByText(
      "No billing run has finished yet · Next Invoices: 25/11/2026",
    ).parentElement;
    expect(jobs).toHaveClass("ui-notice", "warn", "ui-home-jobs");
    expect(
      jobs?.compareDocumentPosition(
        document.querySelector(".ui-home-kpis") as Node,
      ),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByRole("link", { name: "Receive payment" })).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Enter meter readings" }),
    ).toBeNull();
  });

  it("TEST-FE-931 a failed read offers Retry and shows no old numbers; no right to read says so; Khmer words come from the mock-up", async () => {
    let fail = true;
    const { api } = show(() =>
      fail
        ? Promise.reject(new ReportsUnavailableError())
        : Promise.resolve(PAGE),
    );
    expect(
      await screen.findByText(
        "Home could not be loaded. Check the connection and try again.",
      ),
    ).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Vacant Units")).toBeTruthy();
    expect(api.home).toHaveBeenCalledTimes(2);
    cleanup();

    show(() => Promise.reject(new ReportsNotAllowedError()));
    expect(
      await screen.findByText(
        "Your account cannot see the Home numbers. Use the menu to open your work.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    cleanup();

    show(() => Promise.resolve(PAGE), { language: "km" });
    expect(await screen.findByText("បន្ទប់ទំនេរ")).toBeTruthy();
    expect(screen.getByText("ការងារត្រូវធ្វើ")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText("បានបង់ខែនេះ")).toBeTruthy();
    });
  });

  it("TEST-FE-1294 the Problem reports card shows open, urgent and late to a person who may read them; a Manager who checks repair costs sees each cost still waiting with a link; a person without the right reads nothing", async () => {
    const summary = vi.fn(() =>
      Promise.resolve({
        open: 4,
        urgent: 1,
        late: 2,
        costs_to_check: [
          {
            report_id: "r-7",
            report_number: "UP260007",
            kind: "UNIT" as const,
            unit_number: "U101",
            place_en: null,
            place_kh: null,
            entered_at: "2026-11-04T02:40:00Z",
            totals: [
              { currency: "USD" as const, amount_minor: 1400 },
              { currency: "KHR" as const, amount_minor: 40000 },
            ],
          },
        ],
      }),
    );
    const showWith = (capabilities: ReadonlySet<string>) =>
      render(
        <HomeScreen
          active
          capabilities={capabilities}
          homeApi={{ home: vi.fn(() => Promise.resolve(PAGE)) }}
          language="en"
          problemsApi={{ summary }}
          propertyId="property-1"
        />,
      );

    showWith(new Set(["reports.read"]));
    expect(await screen.findByText("Vacant Units")).toBeTruthy();
    expect(summary).not.toHaveBeenCalled();
    expect(screen.queryByText("Problem reports")).toBeNull();
    cleanup();

    showWith(new Set(["reports.read", "problem_reports.read"]));
    expect(await screen.findByText("1 urgent · 2 late")).toBeTruthy();
    expect(summary).toHaveBeenCalledWith("property-1");
    expect(card(/Problem reports/).getAttribute("href")).toBe(
      "#/problems?show=open",
    );
    expect(screen.queryByText("Repair costs to check")).toBeNull();
    cleanup();

    showWith(
      new Set([
        "reports.read",
        "problem_reports.read",
        "problem_reports.costs",
      ]),
    );
    const costs = await screen.findByRole("region", {
      name: "Repair costs to check",
    });
    expect(
      within(costs)
        .getByRole("link", { name: "UP260007" })
        .getAttribute("href"),
    ).toBe(hashForPage("problems", "pr:r-7"));
    expect(within(costs).getByText(/U101 · \$14\.00 \+ 40,000 ៛/)).toBeTruthy();
  });

  it("TEST-FE-1925 Home batch (owner 08/11/2026): Home is drawn with the shared PageHeader (one title, the two buttons beside it) and its cards with the shared CardGrid, the Tasks cards as one named group", async () => {
    show(() => Promise.resolve(PAGE));
    expect(await screen.findByText("Vacant Units")).toBeTruthy();
    const head = document.querySelector("header.ui-pagehead");
    if (!(head instanceof HTMLElement)) throw new Error("no page header");
    expect(
      within(head).getByRole("heading", { level: 1, name: "Home" }),
    ).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      within(head)
        .getAllByRole("link")
        .map((link) => link.textContent),
    )
      // UI standard UX-10 (DL-388): the filled main button is the rightmost.
      .toEqual(["Enter meter readings", "Receive payment"]);
    const cards = document.querySelector(".ui-kpis.ui-home-kpis");
    expect(cards?.querySelectorAll(".ui-home-kpi")).toHaveLength(9);
    // UX-21 (DL-388): the Home cards are the shared card grid, 4 a row from 920 px of its own
    // width, with no class of their own for a count per row (no longer five in a row).
    expect(cards?.className).toBe("ui-kpis ui-home-kpis");
    const tasks = screen.getByRole("group", { name: "Tasks" });
    expect(tasks).toHaveClass("ui-kpis", "ui-tasks");
    expect(tasks).not.toHaveClass("ui-five");
    expect(within(tasks).getAllByRole("button")).toHaveLength(4);
  });

  it("TEST-FE-1931 (owner 12/11/2026, DL-388) an Owner sees the fifteen cards in the DL-388 order: the two Short stays cards, Low stock in place of Paid on time, and Absent today in place of Attendance; a read that fails leaves only its own card out", async () => {
    const all = new Set([
      "reports.home",
      "visit_requests.read",
      "short_stays.read",
      "problem_reports.read",
      "products.read",
      "hr.attendance.read",
    ]);
    const booking = (
      status: string,
      check_in_on: string,
      check_out_on: string,
    ) => ({ status, check_in_on, check_out_on });
    const reads = {
      problemsApi: {
        summary: vi.fn().mockResolvedValue({
          open: 4,
          urgent: 0,
          late: 0,
          costs_to_check: [],
        }),
      },
      visitsApi: {
        visitRequests: vi
          .fn()
          .mockResolvedValue({ today: "2026-11-03", requests: [] }),
      },
      shortStaysApi: {
        list: vi.fn().mockResolvedValue([
          booking("BOOKED", "2026-11-03", "2026-11-05"),
          booking("BOOKED", "2026-11-09", "2026-11-12"),
          booking("BOOKED", "2026-11-20", "2026-11-21"),
          booking("CHECKED_IN", "2026-11-01", "2026-11-04"),
          booking("CHECKED_IN", "2026-11-02", "2026-11-06"),
          // Stays that ended or never began are not counted.
          booking("CHECKED_OUT", "2026-10-30", "2026-11-03"),
          booking("CANCELLED", "2026-11-03", "2026-11-04"),
          booking("NO_SHOW", "2026-11-02", "2026-11-03"),
        ]),
      },
      productsApi: {
        catalogue: vi.fn().mockResolvedValue({
          rules: {},
          categories: [],
          products: [
            { low_stock: true, discontinued: false },
            { low_stock: true, discontinued: false },
            { low_stock: false, discontinued: false },
            // A product no longer sold is not counted.
            { low_stock: true, discontinued: true },
          ],
        }),
      },
      attendanceApi: {
        day: vi.fn().mockResolvedValue({
          absent_today: 1,
          people: [
            { no_check_out: true, scans: [] },
            {
              no_check_out: false,
              scans: [{ needs_check: true, accepted: false }],
            },
            {
              no_check_out: true,
              scans: [{ needs_check: true, accepted: false }],
            },
            {
              no_check_out: false,
              scans: [{ needs_check: true, accepted: true }],
            },
          ],
        }),
      },
    };
    const showAll = (
      over: Record<string, unknown> = {},
      capabilities: ReadonlySet<string> = all,
    ) =>
      render(
        <HomeScreen
          active
          capabilities={capabilities}
          homeApi={{ home: vi.fn(() => Promise.resolve(PAGE)) }}
          language="en"
          propertyId="property-1"
          {...({ ...reads, ...over } as object)}
        />,
      );
    const names = () =>
      Array.from(
        document.querySelectorAll(".ui-home-kpis .ui-home-kpi .ui-kpi-label"),
      ).map((element) => element.textContent);

    showAll();
    expect(await screen.findByText("Absent today")).toBeTruthy();
    await waitFor(() => {
      // DL-388, with no parking spaces in PAGE (so no Vacant parking card).
      expect(names()).toEqual([
        "Unpaid",
        "Paid this month",
        "Overdue",
        "Viewing requests",
        "Check in today",
        "Check out today",
        "Leases ending soon",
        "Notices due",
        "Vacant Units",
        "Problem reports",
        "Missing readings",
        "Low stock",
        "Approvals",
        "Absent today",
        "Birthdays",
      ]);
    });
    expect(reads.shortStaysApi.list).toHaveBeenCalledWith("property-1");
    expect(reads.productsApi.catalogue).toHaveBeenCalledWith("property-1");
    expect(reads.attendanceApi.day).toHaveBeenCalledWith("property-1", null);

    // One guest is still to check in on the business date; the note says all three booked.
    const arriving = card(/Check in today/);
    expect(arriving.textContent).toBe("Check in today13 booked");
    expect(arriving.getAttribute("href")).toBe(
      "#/shortstays?show=arriving&tab=list",
    );
    // Nobody checks out on the business date; the note says the two staying now.
    const leaving = card(/Check out today/);
    expect(leaving.textContent).toBe("Check out today02 staying now");
    expect(leaving.getAttribute("href")).toBe(
      "#/shortstays?show=leaving&tab=list",
    );
    const low = card(/Low stock/);
    expect(low.textContent).toBe("Low stock2");
    expect(low.getAttribute("href")).toBe("#/products?show=low");
    // The server's number; the note says what to check: two scans, two with no check-out.
    const absent = card(/Absent today/);
    expect(absent.textContent).toBe(
      "Absent today1Needs check 2 · No check-out 2",
    );
    expect(absent.getAttribute("href")).toBe("#/attendance?show=day");
    expect(absent).toHaveClass("err");
    // The old banner above the cards is gone.
    expect(screen.queryByText(/Attendance needs attention/)).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Open the daily sheet" }),
    ).toBeNull();
    cleanup();

    // Each of these reads can fail by itself; the other cards still show.
    showAll({
      shortStaysApi: { list: vi.fn().mockRejectedValue(new Error("down")) },
      productsApi: {
        catalogue: vi.fn().mockRejectedValue(new Error("down")),
      },
      attendanceApi: {
        day: vi.fn().mockResolvedValue({ absent_today: 0, people: [] }),
      },
    });
    expect(await screen.findByText("Absent today")).toBeTruthy();
    expect(card(/Absent today/).textContent).toBe("Absent today0");
    expect(card(/Absent today/)).toHaveClass("none");
    expect(names()).not.toContain("Check in today");
    expect(names()).not.toContain("Check out today");
    expect(names()).not.toContain("Low stock");
    cleanup();

    showAll({
      attendanceApi: { day: vi.fn().mockRejectedValue(new Error("down")) },
    });
    await waitFor(() => {
      expect(names()).toHaveLength(14);
    });
    expect(names()).not.toContain("Absent today");
    cleanup();

    // A person without the three rights reads none of them.
    const quiet = {
      shortStaysApi: { list: vi.fn() },
      productsApi: { catalogue: vi.fn() },
      attendanceApi: { day: vi.fn() },
    };
    showAll(quiet, new Set(["reports.home"]));
    expect(await screen.findByText("Vacant Units")).toBeTruthy();
    expect(quiet.shortStaysApi.list).not.toHaveBeenCalled();
    expect(quiet.productsApi.catalogue).not.toHaveBeenCalled();
    expect(quiet.attendanceApi.day).not.toHaveBeenCalled();
    expect(names()).not.toContain("Absent today");
  });

  it("TEST-FE-1932 (owner 12/11/2026) every Home card and Tasks card holds its number beside its name, in the card's head, with the note under it; only Paid this month has a bar", async () => {
    show(() => Promise.resolve(PAGE));
    expect(await screen.findByText("Vacant Units")).toBeTruthy();
    const cards = Array.from(
      document.querySelectorAll(".ui-home-kpis .ui-kpi, .ui-tasks .ui-kpi"),
    );
    expect(cards).toHaveLength(13);
    for (const each of cards) {
      expect(each).toHaveClass("ui-kpi-top");
      const head = each.firstElementChild;
      expect(head).toHaveClass("ui-kpi-head");
      expect(
        Array.from(head?.children ?? []).map((part) => part.className),
      ).toEqual(["ui-kpi-label", "ui-kpi-value ui-num"]);
      // Owner 14/11/2026: the note, when there is one, is under the head.
      const note = head?.nextElementSibling;
      if (note !== null && note !== undefined)
        expect(note).toHaveClass("ui-kpi-note");
    }
    // No bar under Paid this month any more (owner 14/11/2026).
    expect(document.querySelectorAll(".ui-home-meter")).toHaveLength(0);
  });

  it('TEST-FE-1942 (owner 12/11/2026: "check all card is link to correct place") each Home card opens the part of its page that the card counts, named by a word in the address; Approvals, which has one view, opens the page', async () => {
    render(
      <HomeScreen
        active
        capabilities={
          new Set([
            "reports.home",
            "visit_requests.read",
            "short_stays.read",
            "problem_reports.read",
            "products.read",
            "hr.attendance.read",
          ])
        }
        homeApi={{ home: vi.fn(() => Promise.resolve(PAGE)) }}
        language="en"
        propertyId="property-1"
        {...({
          problemsApi: {
            summary: vi.fn().mockResolvedValue({
              open: 4,
              urgent: 0,
              late: 0,
              costs_to_check: [],
            }),
          },
          visitsApi: {
            visitRequests: vi
              .fn()
              .mockResolvedValue({ today: "2026-11-03", requests: [] }),
          },
          shortStaysApi: { list: vi.fn().mockResolvedValue([]) },
          productsApi: {
            catalogue: vi
              .fn()
              .mockResolvedValue({ rules: {}, categories: [], products: [] }),
          },
          attendanceApi: {
            day: vi.fn().mockResolvedValue({ absent_today: 0, people: [] }),
          },
        } as object)}
      />,
    );
    const addresses = () =>
      Array.from(document.querySelectorAll(".ui-home-kpis a.ui-home-kpi")).map(
        (link) => [
          link.querySelector(".ui-kpi-label")?.textContent,
          link.getAttribute("href"),
        ],
      );
    await waitFor(() => {
      // In the DL-388 order.
      expect(addresses()).toEqual([
        ["Unpaid", "#/invoices?show=open"],
        // The money received this month: the Payments page, which opens on This month.
        ["Paid this month", "#/payments"],
        ["Overdue", "#/invoices?show=overdue"],
        ["Viewing requests", "#/visitreqs?show=waiting"],
        ["Check in today", "#/shortstays?show=arriving&tab=list"],
        ["Check out today", "#/shortstays?show=leaving&tab=list"],
        ["Leases ending soon", "#/leases?show=ending"],
        ["Notices due", "#/letters?show=due"],
        ["Vacant Units", "#/units?show=vacant"],
        ["Problem reports", "#/problems?show=open"],
        ["Missing readings", "#/utilities?show=missing"],
        ["Low stock", "#/products?show=low"],
        ["Approvals", "#/approvals"],
        ["Absent today", "#/attendance?show=day"],
        ["Birthdays", "#/customers?show=birthdays"],
      ]);
    });
  });

  it("TEST-FE-2220 (Home screen review, owner 14/11/2026) Missing readings is 0 before the Reading day and the server's count from that day; a note says only the parts above 0", async () => {
    const readings = { count: 46, reading_date: "2026-11-24" };
    expect(readingsMissing(readings, "2026-11-13")).toBe(0);
    expect(readingsMissing(readings, "2026-11-24")).toBe(46);
    expect(readingsMissing(readings, "2026-11-30")).toBe(46);
    expect(
      partsText([
        [0, "0 urgent"],
        [0, "0 late"],
      ]),
    ).toBeUndefined();
    expect(
      partsText([
        [1, "1 urgent"],
        [0, "0 late"],
      ]),
    ).toBe("1 urgent");
    expect(
      partsText([
        [1, "1 urgent"],
        [2, "2 late"],
      ]),
    ).toBe("1 urgent · 2 late");

    // On the Reading day the card shows the server's count.
    show(() =>
      Promise.resolve({
        ...PAGE,
        business_date: "2026-11-24",
      }),
    );
    expect(await screen.findByText("Vacant Units")).toBeTruthy();
    expect(card(/Missing readings/).textContent).toBe("Missing readings15");
    // No card note that only says what the card opens.
    expect(screen.queryByText("Day-20 and day-30 notices")).toBeNull();
    expect(card(/Notices due/).querySelector(".ui-kpi-note")).toBeNull();
  });

  it("TEST-FE-2221 (Home screen review, owner 14/11/2026) the two head buttons share one equal-width group; a calm jobs line stays under the Tasks and no warning bar shows", async () => {
    show(() => Promise.resolve(PAGE));
    expect(await screen.findByText("Vacant Units")).toBeTruthy();
    const buttons = [
      screen.getByRole("link", { name: "Receive payment" }),
      screen.getByRole("link", { name: "Enter meter readings" }),
    ];
    for (const button of buttons) expect(button).toHaveClass("ui-homeact");
    expect(buttons[0]?.parentElement).toBe(buttons[1]?.parentElement);
    expect(buttons[0]?.parentElement).toHaveClass("ui-pagehead-actions");
    // UI standard UX-10 (DL-388): the filled main button, Receive payment, is the rightmost.
    expect(buttons[0]).toHaveClass("primary");
    expect(buttons[0]?.parentElement?.lastElementChild).toBe(buttons[0]);
    expect(document.querySelector(".ui-home-jobs")).toBeNull();
    const calm = screen.getByText(/Rent and Utility Invoices made on/)
      .parentElement as Node;
    expect(
      document.querySelector(".ui-todo-card")?.compareDocumentPosition(calm),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("TEST-FE-2352 (DL-256, DL-388) parking spaces show as Vacant parking after Vacant Units, in vehicle places with the places taken as the note, and open the Parking page; no spaces, no card", async () => {
    show(
      () =>
        Promise.resolve({
          ...PAGE,
          sections: ["units"],
          cards: {
            units_occupied: { occupied: 21, reserved: 1, vacant: 1, total: 23 },
            parking_taken: { taken: 18, total: 24 },
          },
        }),
      { capabilities: new Set(["units.read"]) },
    );
    expect(await screen.findByText("Vacant parking")).toBeInTheDocument();
    const parking = card(/Vacant parking/);
    expect(parking.textContent).toBe("Vacant parking618 of 24 taken");
    expect(parking).toHaveAttribute("href", hashForPage("parking"));
    expect(card(/Vacant Units/).compareDocumentPosition(parking)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    cleanup();

    show(
      () =>
        Promise.resolve({
          ...PAGE,
          sections: ["units"],
          cards: {
            units_occupied: { occupied: 21, reserved: 1, vacant: 1, total: 23 },
            parking_taken: { taken: 0, total: 0 },
          },
        }),
      { capabilities: new Set(["units.read"]) },
    );
    expect(await screen.findByText("Vacant Units")).toBeInTheDocument();
    expect(screen.queryByText("Vacant parking")).toBeNull();
  });

  it("TEST-FE-2781 (DL-388) Home shows its cards in the DL-388 order: all 16 for a person who sees every card, and the same order with no empty place when a card is hidden (no parking spaces, no right to read it)", async () => {
    // DL-388 (Home card order, answer a).
    const DL_388 = [
      "Unpaid",
      "Paid this month",
      "Overdue",
      "Viewing requests",
      "Check in today",
      "Check out today",
      "Leases ending soon",
      "Notices due",
      "Vacant Units",
      "Vacant parking",
      "Problem reports",
      "Missing readings",
      "Low stock",
      "Approvals",
      "Absent today",
      "Birthdays",
    ];
    const all = new Set([
      "reports.home",
      "visit_requests.read",
      "short_stays.read",
      "problem_reports.read",
      "products.read",
      "hr.attendance.read",
    ]);
    const reads = {
      problemsApi: {
        summary: vi.fn().mockResolvedValue({
          open: 2,
          urgent: 0,
          late: 0,
          costs_to_check: [],
        }),
      },
      visitsApi: {
        visitRequests: vi
          .fn()
          .mockResolvedValue({ today: "2026-11-03", requests: [] }),
      },
      shortStaysApi: {
        list: vi.fn().mockResolvedValue([
          {
            status: "BOOKED",
            check_in_on: "2026-11-09",
            check_out_on: "2026-11-12",
          },
          {
            status: "CHECKED_IN",
            check_in_on: "2026-11-01",
            check_out_on: "2026-11-06",
          },
        ]),
      },
      productsApi: {
        catalogue: vi.fn().mockResolvedValue({
          rules: {},
          categories: [],
          products: [{ low_stock: true, discontinued: false }],
        }),
      },
      attendanceApi: {
        day: vi.fn().mockResolvedValue({ absent_today: 0, people: [] }),
      },
    };
    const names = () =>
      Array.from(
        document.querySelectorAll(".ui-home-kpis .ui-home-kpi .ui-kpi-label"),
      ).map((element) => element.textContent);
    // The cards a person who may read only Home does not see.
    const otherReads = new Set([
      "Viewing requests",
      "Check in today",
      "Check out today",
      "Problem reports",
      "Low stock",
      "Absent today",
    ]);
    const cases = [
      {
        name: "all 16 cards",
        parking: { taken: 18, total: 24 },
        capabilities: all,
        expected: DL_388,
      },
      {
        name: "no parking spaces",
        parking: { taken: 0, total: 0 },
        capabilities: all,
        expected: DL_388.filter((label) => label !== "Vacant parking"),
      },
      {
        name: "a person who may read only Home",
        parking: { taken: 18, total: 24 },
        capabilities: new Set(["reports.home"]),
        expected: DL_388.filter((label) => !otherReads.has(label)),
      },
    ];
    for (const each of cases) {
      render(
        <HomeScreen
          active
          capabilities={each.capabilities}
          homeApi={{
            home: vi.fn(() =>
              Promise.resolve({
                ...PAGE,
                cards: { ...PAGE.cards, parking_taken: each.parking },
              }),
            ),
          }}
          language="en"
          propertyId="property-1"
          {...(reads as object)}
        />,
      );
      await waitFor(() => {
        expect(names()).toHaveLength(each.expected.length);
      });
      expect
        .soft(names(), `${each.name}: the Home cards in the DL-388 order`)
        .toEqual(each.expected);
      // A hidden card leaves its place; the cards after it move up (UX-22).
      const grid = document.querySelector(".ui-home-kpis");
      expect
        .soft(
          Array.from(grid?.children ?? []).map((child) =>
            child.classList.contains("ui-home-kpi")
              ? "card"
              : `empty place: ${child.outerHTML}`,
          ),
          `${each.name}: every place in the Home card grid holds a card`,
        )
        .toEqual(each.expected.map(() => "card"));
      cleanup();
    }
  });

  it("TEST-FE-2820 (DL-388, UX-26, UX-50) Absent today shows the server's number, red only above 0 and a dash when the server sent none, with the scans to check and missing check-outs as its note; Vacant parking shows the free places with the places taken as its note; each opens its page", async () => {
    const cardOf = (label: string) =>
      Array.from(document.querySelectorAll(".ui-home-kpis a.ui-home-kpi")).find(
        (link) => link.querySelector(".ui-kpi-label")?.textContent === label,
      );
    const names = () =>
      Array.from(
        document.querySelectorAll(".ui-home-kpis .ui-home-kpi .ui-kpi-label"),
      ).map((element) => element.textContent);
    const colourOf = (link: Element) => {
      if (link.classList.contains("err")) return "red";
      if (link.classList.contains("warn")) return "amber";
      return link.classList.contains("none") ? "quiet" : "plain";
    };
    /** Compares one card with what it must show; a missing card names the cards that are there. */
    const check = (
      name: string,
      label: string,
      expected: {
        number: string;
        note: string | null;
        colour: string;
        address: string;
      },
    ) => {
      const link = cardOf(label);
      if (link === undefined) {
        expect
          .soft(
            link,
            `${name}: Home has no "${label}" card; its cards are ${names().join(", ")}`,
          )
          .toBeDefined();
        return;
      }
      expect
        .soft(
          {
            number: link.querySelector(".ui-kpi-value")?.textContent,
            note: link.querySelector(".ui-kpi-note")?.textContent ?? null,
            colour: colourOf(link),
            address: link.getAttribute("href"),
          },
          `${name}: the number, note, colour and address of the "${label}" card`,
        )
        .toEqual(expected);
    };

    // Two people with a scan to check and one with no check-out: three lines to check, so the
    // number of the card can never be taken from them.
    const toCheck = [
      { no_check_out: false, scans: [{ needs_check: true, accepted: false }] },
      { no_check_out: false, scans: [{ needs_check: true, accepted: false }] },
      { no_check_out: true, scans: [] },
    ];
    const note = "Needs check 2 · No check-out 1";
    const days = [
      {
        name: "absent_today 2",
        day: { absent_today: 2, people: toCheck },
        expected: { number: "2", note, colour: "red" },
      },
      {
        name: "absent_today 0",
        day: { absent_today: 0, people: [] },
        expected: { number: "0", note: null, colour: "quiet" },
      },
      {
        name: "absent_today 0 with 2 scans to check",
        day: { absent_today: 0, people: toCheck },
        expected: { number: "0", note, colour: "quiet" },
      },
      {
        name: "absent_today null with 2 scans to check",
        day: { absent_today: null, people: toCheck },
        expected: { number: "—", note, colour: "quiet" },
      },
      {
        name: "absent_today left out",
        day: { people: [] },
        expected: { number: "—", note: null, colour: "quiet" },
      },
    ];
    // The nine cards of PAGE come from the Home read; the daily sheet adds one.
    const homeReadCards = 9;
    for (const each of days) {
      render(
        <HomeScreen
          active
          attendanceApi={{ day: vi.fn().mockResolvedValue(each.day) }}
          capabilities={new Set(["reports.home", "hr.attendance.read"])}
          homeApi={{ home: vi.fn(() => Promise.resolve(PAGE)) }}
          language="en"
          propertyId="property-1"
        />,
      );
      await waitFor(() => {
        expect(
          names(),
          `${each.name}: the Home cards with the one of the daily sheet`,
        ).toHaveLength(homeReadCards + 1);
      });
      check(each.name, "Absent today", {
        ...each.expected,
        address: "#/attendance?show=day",
      });
      cleanup();
    }

    const spaces = [
      {
        name: "parking 18 of 24 taken",
        parking: { taken: 18, total: 24 },
        expected: { number: "6", note: "18 of 24 taken", colour: "plain" },
      },
      {
        name: "parking 24 of 24 taken",
        parking: { taken: 24, total: 24 },
        expected: { number: "0", note: "24 of 24 taken", colour: "quiet" },
      },
      {
        name: "no parking spaces",
        parking: { taken: 0, total: 0 },
        expected: null,
      },
    ];
    for (const each of spaces) {
      show(
        () =>
          Promise.resolve({
            ...PAGE,
            cards: { ...PAGE.cards, parking_taken: each.parking },
          }),
        { capabilities: new Set(["reports.home"]) },
      );
      expect(await screen.findByText("Vacant Units")).toBeInTheDocument();
      if (each.expected === null) {
        expect
          .soft(names(), `${each.name}: Home has no parking card`)
          .toHaveLength(homeReadCards);
      } else {
        check(each.name, "Vacant parking", {
          ...each.expected,
          address: "#/parking",
        });
      }
      cleanup();
    }
  });

  it("TEST-FE-2822 (DL-388, UX-26) Check in today counts only the guests still to check in today and Check out today only the guests still to check out today, in the plain colour and quiet at 0, with every booking still to come and every guest staying now as their notes; each opens the Bookings list on those guests, in English and Khmer", async () => {
    const booking = (
      status: string,
      check_in_on: string,
      check_out_on: string,
    ) => ({ status, check_in_on, check_out_on });
    // The business date of PAGE is 03/11/2026.
    const days = [
      {
        name: "1 guest to check in today and 2 to check out today",
        bookings: [
          booking("BOOKED", "2026-11-03", "2026-11-05"),
          booking("BOOKED", "2026-11-09", "2026-11-12"),
          booking("BOOKED", "2026-11-20", "2026-11-21"),
          booking("CHECKED_IN", "2026-11-01", "2026-11-03"),
          booking("CHECKED_IN", "2026-11-02", "2026-11-03"),
          booking("CHECKED_IN", "2026-11-02", "2026-11-06"),
          // Checked in today already: staying, no longer to check in.
          booking("CHECKED_IN", "2026-11-03", "2026-11-04"),
          // Stays that ended or never began are in no number and no note.
          booking("CHECKED_OUT", "2026-10-30", "2026-11-03"),
          booking("CANCELLED", "2026-11-03", "2026-11-04"),
          booking("NO_SHOW", "2026-11-03", "2026-11-04"),
        ],
        arriving: { number: "1", total: 3, colour: "plain" },
        leaving: { number: "2", total: 4, colour: "plain" },
      },
      {
        name: "guests due on other days only",
        bookings: [
          booking("BOOKED", "2026-11-04", "2026-11-05"),
          booking("BOOKED", "2026-11-09", "2026-11-12"),
          booking("CHECKED_IN", "2026-11-01", "2026-11-04"),
        ],
        arriving: { number: "0", total: 2, colour: "quiet" },
        leaving: { number: "0", total: 1, colour: "quiet" },
      },
      {
        // Answer 5 (a): a late guest is in the note, not in the number.
        name: "guests late from an earlier day",
        bookings: [
          booking("BOOKED", "2026-11-02", "2026-11-05"),
          booking("CHECKED_IN", "2026-10-30", "2026-11-02"),
          booking("CHECKED_IN", "2026-10-31", "2026-11-01"),
        ],
        arriving: { number: "0", total: 1, colour: "quiet" },
        leaving: { number: "0", total: 2, colour: "quiet" },
      },
      {
        name: "no bookings",
        bookings: [],
        arriving: { number: "0", total: 0, colour: "quiet" },
        leaving: { number: "0", total: 0, colour: "quiet" },
      },
    ];
    const words = [
      {
        language: "en",
        arriving: "Check in today",
        leaving: "Check out today",
        booked: (count: number) => `${String(count)} booked`,
        staying: (count: number) => `${String(count)} staying now`,
      },
      {
        language: "km",
        arriving: "ភ្ញៀវចូលថ្ងៃនេះ",
        leaving: "ភ្ញៀវចេញថ្ងៃនេះ",
        booked: (count: number) => `បានកក់ ${String(count)}`,
        staying: (count: number) => `កំពុងស្នាក់ ${String(count)}`,
      },
    ] as const;
    const cards = () =>
      Array.from(document.querySelectorAll(".ui-home-kpis a.ui-home-kpi"));
    const labelOf = (link: Element) =>
      link.querySelector(".ui-kpi-label")?.textContent;
    const colourOf = (link: Element) => {
      if (link.classList.contains("err")) return "red";
      if (link.classList.contains("warn")) return "amber";
      return link.classList.contains("none") ? "quiet" : "plain";
    };
    // The nine cards of PAGE come from the Home read; the bookings add two.
    const homeReadCards = 9;
    for (const word of words) {
      for (const day of days) {
        const name = `${day.name} (${word.language})`;
        render(
          <HomeScreen
            active
            capabilities={new Set(["reports.home", "short_stays.read"])}
            homeApi={{ home: vi.fn(() => Promise.resolve(PAGE)) }}
            language={word.language}
            propertyId="property-1"
            {...({
              shortStaysApi: {
                list: vi.fn().mockResolvedValue(day.bookings),
              },
            } as object)}
          />,
        );
        await waitFor(() => {
          expect(
            cards().map(labelOf),
            `${name}: the Home cards with the two of the bookings`,
          ).toHaveLength(homeReadCards + 2);
        });
        const expected = [
          {
            label: word.arriving,
            number: day.arriving.number,
            note:
              day.arriving.total === 0 ? null : word.booked(day.arriving.total),
            colour: day.arriving.colour,
            address: "#/shortstays?show=arriving&tab=list",
          },
          {
            label: word.leaving,
            number: day.leaving.number,
            note:
              day.leaving.total === 0 ? null : word.staying(day.leaving.total),
            colour: day.leaving.colour,
            address: "#/shortstays?show=leaving&tab=list",
          },
        ];
        for (const { label, ...shown } of expected) {
          const link = cards().find((each) => labelOf(each) === label);
          if (link === undefined) {
            expect
              .soft(
                link,
                `${name}: Home has no "${label}" card; its cards are ${cards().map(labelOf).join(", ")}`,
              )
              .toBeDefined();
            continue;
          }
          expect
            .soft(
              {
                number: link.querySelector(".ui-kpi-value")?.textContent,
                note: link.querySelector(".ui-kpi-note")?.textContent ?? null,
                colour: colourOf(link),
                address: link.getAttribute("href"),
              },
              `${name}: the number, note, colour and address of the "${label}" card`,
            )
            .toEqual(shown);
        }
        cleanup();
      }
    }
  });
});
