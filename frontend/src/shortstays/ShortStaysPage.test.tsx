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
  type CustomerApi,
  type CustomerDetail,
  CustomerConflictError,
} from "../customerClient";
import { staysNowOf } from "../home/HomeScreen";
import type { InvoiceResource } from "../invoiceClient";
import { type InvoicesData, payerIds } from "../invoices/invoicesData";
import type { ProblemType } from "../problems/problemsClient";
import { invoiceType, ivt } from "../invoices/text";
import { lineWords } from "../payments/ReceiptDocument";
import { pyt } from "../payments/text";
import { useHashPage } from "../shell/useHashPage";
import { bookingRefusal } from "./NewBooking";
import { ShortStaysPage } from "./ShortStaysPage";
import { nextStep } from "./TodayPanel";
import { SiteCalendars } from "./SiteCalendars";
import { WeekReport as WeekReportView } from "./WeekReport";
import {
  addDays,
  type Booking,
  type CleaningDay,
  type CleaningTask,
  type GuestHistory,
  type NewBooking,
  type PriceLine,
  type ShortStaysApi,
  shortStaysApi,
  ShortStaysError,
  type SiteCalendar,
  type StayCalendar,
  type StayPrice,
  type StayQuote,
  type WeekReport,
} from "./shortStaysClient";

const NOW = new Date("2026-11-04T03:00:00Z"); // 10:00 in Phnom Penh

beforeEach(() => {
  window.location.hash = "#/shortstays";
});

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

function calendar(from: string, days: number): StayCalendar {
  return {
    from,
    days,
    today: "2026-11-04",
    units: [
      {
        unit_id: "u-501",
        unit_number: "U501",
        unit_type: "STUDIO",
        status: "VACANT",
        for_rent: true,
        monthly_rent_usd_cents: 29900,
        bookings: [
          {
            booking_id: "b-1",
            booking_number: "ST260001",
            guest_name: "Lim Dara",
            status: "BOOKED",
            source: "WALK_IN",
            check_in_on: "2026-11-05",
            check_out_on: "2026-11-08",
            paid: false,
          },
        ],
        leases: [],
        reserved: false,
        site_holds: [],
      },
      {
        unit_id: "u-503",
        unit_number: "U503",
        unit_type: "ONE_BEDROOM",
        status: "VACANT",
        for_rent: true,
        monthly_rent_usd_cents: 26900,
        bookings: [],
        leases: [
          { lease_id: "l-1", start_date: "2026-11-10", end_date: "2027-05-09" },
        ],
        reserved: false,
        site_holds: [],
      },
    ],
  };
}

const LINE: PriceLine = {
  position: 1,
  kind: "NIGHTS",
  quantity: 3,
  unit_price_usd_cents: 2600,
  discount_basis_points: 3000,
  amount_usd_cents: 5460,
};
const LINES = [LINE];

function price0(extra: Partial<StayPrice> = {}): StayPrice {
  return {
    unit_id: "u-503",
    unit_number: "U503",
    unit_type: "ONE_BEDROOM",
    check_in_on: "2026-11-06",
    check_out_on: "2026-11-07",
    nights: 1,
    night_usd_cents: 2600,
    week_usd_cents: 12500,
    total_usd_cents: 2600,
    charged_as_whole_weeks: false,
    lines: [
      {
        ...LINE,
        quantity: 1,
        discount_basis_points: 0,
        amount_usd_cents: 2600,
      },
    ],
    month_only_usd_cents: 40500,
    suggest_month: false,
    blockers: [],
    site_holds: [],
    ...extra,
  };
}

const BOOKING: Booking = {
  booking_id: "b-1",
  booking_number: "ST260001",
  unit_id: "u-501",
  unit_number: "U501",
  unit_type: "STUDIO",
  customer_id: "c-1",
  guest_name: "Lim Dara",
  guest_phone: "010 333 444",
  guest_count: 2,
  check_in_on: "2026-11-05",
  check_out_on: "2026-11-08",
  nights: 3,
  source: "WALK_IN",
  site_name: null,
  site_reference: null,
  note: "Late arrival",
  status: "BOOKED",
  total_usd_cents: 6090,
  version: 1,
  created_at: "2026-11-04T02:00:00Z",
  lines: [{ ...LINE, unit_price_usd_cents: 2900, amount_usd_cents: 6090 }],
  history: [
    {
      kind: "BOOKED",
      occurred_at: "2026-11-04T02:00:00Z",
      note: null,
      by_name: "Kompheak",
      by_app: false,
    },
  ],
  unit_status: "VACANT",
  guest_has_id: true,
  payment: "NOT_BILLED",
  invoice: null,
  deposit: null,
  room_check: null,
  damages: [],
  problems: [],
  damage_decision: null,
  damage_due: false,
  extra_invoices: [],
  early_check_in: false,
  late_check_out: false,
  fee_usd_cents: 500,
  check_in_time: 840,
  check_out_time: 720,
  late_check_out_until: 1080,
  cleans: [],
  free_cancel_until: "2026-11-03",
  cancel_reason: null,
  paid_usd_cents: 0,
  cancellation: null,
  credit: null,
  lease_off_usd_cents: 5000,
  lease_offer: null,
  lease_drafts: [],
  returning_guest: false,
  problem_guest: false,
  review_asked_at: null,
};

/** Booking b-1 checks in today (04/11) for 3 nights. */
const TODAY_STAY: Booking = {
  ...BOOKING,
  check_in_on: "2026-11-04",
  check_out_on: "2026-11-07",
};

const INVOICE = {
  invoice_id: "i-1",
  invoice_number: "INV-000123",
  status: "ISSUED",
  total_usd_cents: 6090,
  due_usd_cents: 6090,
};

const DEPOSIT: NonNullable<Booking["deposit"]> = {
  deposit_id: "d-1",
  kind: "CASH",
  amount_usd_cents: 5000,
  hold_reference: null,
  card_last4: null,
  status: "HELD",
  kept_usd_cents: 0,
  taken_at: "2026-11-04T03:00:00Z",
  ended_at: null,
};

function guestHistory(extra: Partial<GuestHistory> = {}): GuestHistory {
  return {
    customer_id: "c-1",
    legal_name: "Lim Dara",
    phone_number: "010 333 444",
    stays: [],
    stays_done: 0,
    nights_done: 0,
    spent_usd_cents: 0,
    returning: false,
    problem_guest: false,
    notes: [],
    thank_you_usd_cents: 300,
    ...extra,
  };
}

function weekReport(extra: Partial<WeekReport> = {}): WeekReport {
  return {
    from: "2026-11-02",
    to: "2026-11-08",
    so_far: true,
    base_occupancy_points: 4000,
    change_over_usd_cents: 500,
    linen_usd_cents: 200,
    units: [
      {
        unit_id: "u-501",
        unit_number: "U501",
        nights: 3,
        income_usd_cents: 6090,
        site_fees_usd_cents: 0,
        cleaning_usd_cents: 700,
        net_usd_cents: 5390,
      },
      {
        unit_id: "u-503",
        unit_number: "U503",
        nights: 0,
        income_usd_cents: 0,
        site_fees_usd_cents: 0,
        cleaning_usd_cents: 0,
        net_usd_cents: 0,
      },
    ],
    totals: {
      units: 2,
      unit_nights: 14,
      nights: 3,
      income_usd_cents: 6090,
      site_fees_usd_cents: 0,
      cleaning_usd_cents: 700,
      net_usd_cents: 5390,
      occupancy_points: 2142,
    },
    leases: [],
    damages: [],
    complaints: [],
    sources: [{ source: "WALK_IN", site_name: null, stays: 1 }],
    cancellations: { count: 0, kept_usd_cents: 0 },
    ...extra,
  };
}

/** DL-222: the problem types a room check offers; a water leak is always urgent. */
const PROBLEM_TYPES: ProblemType[] = [
  {
    id: "pt-1",
    code: "FURNITURE",
    name_en: "Furniture",
    name_kh: "គ្រឿងសង្ហារិម",
    icon: "sofa",
    always_urgent: false,
  },
  {
    id: "pt-2",
    code: "WATER_LEAK",
    name_en: "Water leak",
    name_kh: null,
    icon: "water",
    always_urgent: true,
  },
];

/** DL-222: checked out, the deposit held, the room check still to do. */
function checkedOut(extra: Partial<Booking> = {}): Booking {
  return {
    ...TODAY_STAY,
    status: "CHECKED_OUT",
    payment: "PAID",
    invoice: INVOICE,
    deposit: DEPOSIT,
    room_check: {
      task_id: "t-1",
      task_on: "2026-11-04",
      status: "TO_DO",
      note: null,
      done_at: null,
      done_by_name: null,
      problem_found_by_name: null,
    },
    ...extra,
  };
}

const ROOM_DONE: Booking["room_check"] = {
  task_id: "t-1",
  task_on: "2026-11-04",
  status: "DONE",
  note: null,
  done_at: "2026-11-04T04:00:00Z",
  done_by_name: null,
  problem_found_by_name: null,
};

const PROBLEM: Booking["problems"][number] = {
  report_id: "r-1",
  report_number: "UP260007",
  description: "Lamp broken",
  type_name_en: "Furniture",
  type_name_kh: "គ្រឿងសង្ហារិម",
  urgent: true,
  status: "RECEIVED",
};

/**
 * A made-up calendar answer as the real server sends it for the days asked (migrations
 * 20270602_312 and, for the site holds, 20270606_316). A booking whose check-out day is the
 * first day asked is not in it; a Lease that ends on that day is.
 */
function asServerSends(
  found: StayCalendar,
  from: string,
  days: number,
): StayCalendar {
  const to = addDays(from, days);
  return {
    ...found,
    units: found.units.map((unit) => ({
      ...unit,
      bookings: unit.bookings.filter(
        (booking) =>
          ["BOOKED", "CHECKED_IN", "CHECKED_OUT"].includes(booking.status) &&
          booking.check_in_on < to &&
          booking.check_out_on > from,
      ),
      leases: unit.leases.filter(
        (lease) => lease.start_date < to && lease.end_date >= from,
      ),
      site_holds: unit.site_holds.filter(
        (hold) => hold.start_on < to && hold.end_on > from,
      ),
    })),
  };
}

/** Every calendar answer, also one a test gives itself, follows the server's rule. */
function fakeApi(overrides: Partial<ShortStaysApi> = {}): ShortStaysApi {
  const {
    calendar: answer = (_: string, from: string, days: number) =>
      Promise.resolve(calendar(from, days)),
    ...others
  } = overrides;
  return {
    calendar: vi.fn((propertyId: string, from: string, days: number) =>
      answer(propertyId, from, days).then((found) =>
        asServerSends(found, from, days),
      ),
    ),
    price: vi.fn(() => Promise.resolve(price0())),
    list: vi.fn(() => Promise.resolve([BOOKING])),
    get: vi.fn(() => Promise.resolve(BOOKING)),
    book: vi.fn((_: string, body: NewBooking) =>
      Promise.resolve({
        ...BOOKING,
        booking_id: "b-2",
        booking_number: "ST260002",
        unit_id: body.unit_id,
      }),
    ),
    step: vi.fn(() => Promise.resolve(BOOKING)),
    moveUnits: vi.fn(() => Promise.resolve([])),
    decide: vi.fn(() => Promise.resolve(BOOKING)),
    cleaning: vi.fn((_: string, day: string) =>
      Promise.resolve({ day, today: "2026-11-04", tasks: [], cleaners: [] }),
    ),
    finishTask: vi.fn(() =>
      Promise.resolve({
        day: "2026-11-04",
        today: "2026-11-04",
        tasks: [],
        cleaners: [],
      }),
    ),
    assignTask: vi.fn(() => Promise.reject(new Error("not used"))),
    siteCalendars: vi.fn(() => Promise.resolve([])),
    saveSiteCalendar: vi.fn(() => Promise.reject(new Error("not used"))),
    guest: vi.fn((_: string, customerId: string) =>
      Promise.resolve(guestHistory({ customer_id: customerId })),
    ),
    addGuestNote: vi.fn(() => Promise.reject(new Error("not used"))),
    quotes: vi.fn(() => Promise.resolve([])),
    quote: vi.fn(() => Promise.reject(new Error("not used"))),
    weekReport: vi.fn((_: string, from: string) =>
      Promise.resolve(weekReport({ from })),
    ),
    complaint: vi.fn(() => Promise.resolve()),
    creditsDue: vi.fn(() => Promise.resolve([])),
    damageDue: vi.fn(() => Promise.resolve([])),
    problemTypes: vi.fn(() => Promise.resolve(PROBLEM_TYPES)),
    refundMethods: vi.fn(() => Promise.resolve([])),
    refund: vi.fn(() => Promise.reject(new Error("not used"))),
    ...others,
  };
}

function customer(extra: Partial<CustomerDetail> = {}): CustomerDetail {
  return {
    customer_id: "c-new",
    legal_name: "Meas Rina",
    phone_number: "012 555 666",
    email_address: null,
    contact_address: null,
    memo: null,
    id_document_number: "N123456",
    date_of_birth: null,
    gender: null,
    nationality: null,
    version: 1,
    active: true,
    deactivated_at: null,
    deactivation_reason: null,
    relationships: {
      reservations: [],
      primary_tenant_leases: [],
      signer_leases: [],
      occupancies: [],
      invoices: [],
      payments: [],
      customer_credit: [],
      refunds: [],
    },
    audit_history: [],
    audit_history_next_cursor: null,
    can_manage: true,
    can_deactivate: false,
    can_view_audit: false,
    audit_history_available: false,
    ...extra,
  };
}

function fakeCustomers(overrides: Partial<CustomerApi> = {}): CustomerApi {
  return {
    list: vi.fn(() =>
      Promise.resolve({
        items: [
          {
            customer_id: "c-1",
            legal_name: "Lim Dara",
            phone_number: "010 333 444",
            active: true,
            relationship_indicators: [],
          },
        ],
        next_cursor: null,
        can_manage: true,
      }),
    ),
    create: vi.fn(() => Promise.resolve(customer())),
    ...overrides,
  } as unknown as CustomerApi;
}

function byId(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`No element #${id}`);
  return found;
}

const DESK = new Set(["short_stays.read", "short_stays.desk"]);

function show(
  props: {
    api?: ShortStaysApi;
    customerApi?: CustomerApi;
    capabilities?: ReadonlySet<string> | null;
    language?: "en" | "km";
  } = {},
) {
  const api = props.api ?? fakeApi();
  const customerApi = props.customerApi ?? fakeCustomers();
  render(
    <ShortStaysPage
      active
      api={api}
      capabilities={
        props.capabilities === undefined ? DESK : props.capabilities
      }
      customerApi={customerApi}
      language={props.language ?? "en"}
      now={NOW}
      propertyId="p-1"
    />,
  );
  return { api, customerApi };
}

function go(hash: string) {
  window.location.hash = hash;
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** The page as the app keeps it: still there, but not active, while another page is open. */
function PageInApp({
  api,
  language,
}: {
  api: ShortStaysApi;
  language: "en" | "km";
}) {
  const page = useHashPage();
  return (
    <ShortStaysPage
      active={page === "shortstays"}
      api={api}
      capabilities={DESK}
      customerApi={fakeCustomers()}
      language={language}
      now={NOW}
      propertyId="p-1"
    />
  );
}

describe("Daily and weekly rent: Short stays", () => {
  it("TEST-FE-1600 shows one row per Unit and one bar per stay, each with a word", async () => {
    const { api } = show();
    const table = await screen.findByRole("table");
    expect(api.calendar).toHaveBeenCalledWith("p-1", "2026-11-04", 14);
    const u501 = within(table).getByRole("row", { name: /U501/ });
    // Leasing batch (owner 13/11/2026): the stay is one bar with the guest's name; not paid yet
    // is said too (an orange dot on the screen). It opens the booking. U10 (DL-316): its state
    // is in words under the name, and in its name for a screen reader.
    const bar = within(u501).getByRole("link", { name: /Lim Dara/ });
    expect(bar).toHaveAttribute("href", "#/shortstays/st%3Ab-1");
    expect(bar).toHaveAccessibleName("Lim Dara · Booked · Not paid · ST260001");
    expect(bar).toHaveTextContent("Lim DaraBooked · Not paid");
    expect(bar.closest("td")).toHaveAttribute("colspan", "3");
    // Today is free: the square opens New booking for that Unit and night.
    expect(
      within(u501).getByRole("link", {
        name: "New booking: U501, night of 04/11/2026",
      }),
    ).toHaveAttribute("href", "#/shortstays/new%3Au-501%3A2026-11-04");
    // The Units sit under their Unit type, whose row counts the free rooms each night.
    expect(
      within(table).getByRole("rowheader", { name: "1 bedroom" }),
    ).toBeInTheDocument();
    const u503 = within(table).getByRole("row", { name: /U503/ });
    expect(within(u503).getAllByText("Lease")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Later/ }));
    await waitFor(() => {
      expect(api.calendar).toHaveBeenLastCalledWith("p-1", "2026-11-11", 14);
    });
    expect(
      await screen.findByText("11/11/2026 to 24/11/2026"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await waitFor(() => {
      expect(api.calendar).toHaveBeenLastCalledWith("p-1", "2026-11-04", 14);
    });
  });

  it("TEST-FE-1601 lists bookings and opens one with its price lines and history", async () => {
    const { api } = show();
    fireEvent.click(await screen.findByRole("link", { name: "Bookings" }));
    const row = await screen.findByRole("row", { name: /ST260001/ });
    expect(within(row).getByText("$60.90")).toBeInTheDocument();
    expect(within(row).getByText("3 nights")).toBeInTheDocument();
    expect(within(row).getByText("Walk-in")).toBeInTheDocument();
    expect(screen.getByText("1 booking")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("link", { name: "ST260001" }));
    expect(
      await screen.findByRole("heading", { name: "ST260001" }),
    ).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith("p-1", "b-1");
    expect(screen.getByText("3 × night $29.00")).toBeInTheDocument();
    expect(screen.getByText("(30% off)")).toBeInTheDocument();
    expect(screen.getByText("Late arrival")).toBeInTheDocument();
    expect(screen.getByText("05/11/2026 to 08/11/2026")).toBeInTheDocument();
  });

  it("TEST-FE-1602 books a free night for a guest who is a Customer, at the server's price", async () => {
    go("#/shortstays/new:u-503:2026-11-06");
    const api = fakeApi({
      price: vi.fn(() =>
        Promise.resolve(
          price0({
            nights: 3,
            check_out_on: "2026-11-09",
            lines: LINES,
            total_usd_cents: 5460,
          }),
        ),
      ),
    });
    const { customerApi } = show({ api });
    // Owner 16/11/2026: two months side by side; check-in, then check-out, and the nights show.
    const dates = await screen.findByRole("group", {
      name: "Check-in and check-out",
    });
    expect(within(dates).getByText("November 2026")).toBeInTheDocument();
    expect(within(dates).getByText("December 2026")).toBeInTheDocument();
    expect(
      within(dates).getByRole("button", { name: "Wed 04/11/2026" }),
    ).not.toBeDisabled();
    expect(
      within(dates).getByRole("button", { name: "Tue 03/11/2026" }),
    ).toBeDisabled();
    fireEvent.click(
      within(dates).getByRole("button", { name: "Fri 06/11/2026" }),
    );
    expect(
      within(dates).getByText("Now tap the check-out day."),
    ).toBeInTheDocument();
    fireEvent.mouseEnter(
      within(dates).getByRole("button", { name: "Mon 09/11/2026" }),
    );
    expect(within(dates).getByText("(3 nights)")).toBeInTheDocument();
    fireEvent.click(
      within(dates).getByRole("button", { name: "Mon 09/11/2026" }),
    );
    // The calendar closes; the box says the stay and its nights.
    const box = screen.getByRole("button", {
      name: /^Check-in and check-out/,
    });
    expect(box).toHaveTextContent("Mon 09/11/2026");
    expect(box).toHaveTextContent("3 nights");
    expect(box).toHaveAttribute("aria-expanded", "false");
    await waitFor(() => {
      expect(api.price).toHaveBeenLastCalledWith(
        "p-1",
        "u-503",
        "2026-11-06",
        "2026-11-09",
      );
    });
    expect(await screen.findByText("3 × night $26.00")).toBeInTheDocument();
    expect(screen.getAllByText("$54.60")).toHaveLength(2);
    expect(screen.getByLabelText(/^Unit/)).toHaveValue("u-503");
    // Typing the phone shows the matching Customers (owner test 06/11/2026).
    fireEvent.change(screen.getByLabelText(/^Phone/), {
      target: { value: "010" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Choose" }));
    expect(customerApi.list).toHaveBeenCalledWith("p-1", {
      query: "010",
      active: true,
    });
    fireEvent.change(screen.getByLabelText(/^Note/), {
      target: { value: " Late arrival " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    expect(
      await screen.findByText("Booking ST260002 made."),
    ).toBeInTheDocument();
    expect(api.book).toHaveBeenCalledWith("p-1", {
      unit_id: "u-503",
      customer_id: "c-1",
      guest_count: 1,
      check_in_on: "2026-11-06",
      check_out_on: "2026-11-09",
      source: "WALK_IN",
      note: "Late arrival",
    });
    expect(window.location.hash).toBe("#/shortstays/st%3Ab-2");
  });

  it("TEST-FE-1603 says what is missing, why a Unit cannot be booked, and offers the monthly Lease", async () => {
    go("#/shortstays/new:u-501:2026-11-06");
    const api = fakeApi({
      price: vi.fn(() =>
        Promise.resolve(
          price0({
            unit_id: "u-501",
            unit_number: "U501",
            suggest_month: true,
            blockers: ["BOOKED"],
          }),
        ),
      ),
    });
    show({ api, capabilities: DESK });
    expect(
      await screen.findByText("Another guest has booked one of these nights."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "This stay costs more than the 1-month-only rent of $405.00. Offer the monthly Lease.",
      ),
    ).toBeInTheDocument();
    // U501 is booked on the 6th, so it is marked not free; U503 is free.
    expect(
      screen.getByRole("option", { name: "U501 · Studio · not free" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "U503 · 1 bedroom" }),
    ).not.toBeDisabled();
    // Without customers.manage the desk cannot add a guest here.
    expect(
      screen.getByText(/Your account may not add Customers/),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Booked by/), {
      target: { value: "BOOKING_SITE" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    const summary = await screen.findByRole("alert");
    expect(
      within(summary).getByText("3 things need fixing:"),
    ).toBeInTheDocument();
    expect(
      within(summary).getByText("Choose the guest or add a new one."),
    ).toBeInTheDocument();
    expect(
      within(summary).getByText("Name the booking site."),
    ).toBeInTheDocument();
    expect(
      within(summary).getByText("These nights cannot be booked in this Unit."),
    ).toBeInTheDocument();
    expect(api.book).not.toHaveBeenCalled();
  });

  it("TEST-FE-1604 adds a new guest as a Customer once, even when the booking is tried again", async () => {
    go("#/shortstays/new:u-503:2026-11-06");
    const book = vi
      .fn<ShortStaysApi["book"]>()
      .mockRejectedValueOnce(
        new ShortStaysError(
          409,
          "The Unit is already booked on one of these nights",
        ),
      )
      .mockResolvedValueOnce({
        ...BOOKING,
        booking_id: "b-3",
        booking_number: "ST260003",
      });
    const api = fakeApi({ book });
    const create = vi
      .fn<CustomerApi["create"]>()
      .mockRejectedValueOnce(
        new CustomerConflictError([
          {
            customer_id: "c-9",
            legal_name: "Meas Rina",
            active: true,
            relationship_indicators: [],
          },
        ]),
      )
      .mockResolvedValue(customer());
    const { customerApi } = show({
      api,
      customerApi: fakeCustomers({ create }),
      capabilities: new Set([...DESK, "customers.manage"]),
    });
    await screen.findByLabelText(/^Full name/);
    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    expect(
      await screen.findAllByText("Enter the guest's full name."),
    ).toHaveLength(2);
    fireEvent.change(screen.getByLabelText(/^Full name/), {
      target: { value: "Meas Rina" },
    });
    fireEvent.change(screen.getByLabelText(/^ID or passport number/), {
      target: { value: "N123456" },
    });
    fireEvent.change(screen.getByLabelText(/^Phone/), {
      target: { value: "012 555 666" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    // The same name is already a Customer: the desk says it is another person.
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Another person: add the new guest",
      }),
    );
    expect(
      await screen.findByText(/Someone has just booked one of these nights/),
    ).toBeInTheDocument();
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1]?.[2]).toEqual({
      legal_name: "Meas Rina",
      id_document_number: "N123456",
      phone_number: "012 555 666",
      confirmed_distinct: true,
    });
    // The guest is now a Customer; the next try books without adding them again.
    expect(screen.getByText("Meas Rina")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    expect(
      await screen.findByText("Booking ST260003 made."),
    ).toBeInTheDocument();
    expect(customerApi.create).toHaveBeenCalledTimes(2);
    expect(book.mock.calls[1]?.[1].customer_id).toBe("c-new");
  });

  it("TEST-FE-1606 makes the Invoice, then sends the desk to Receive payment", async () => {
    const step = vi.fn(() =>
      Promise.resolve({
        ...TODAY_STAY,
        payment: "UNPAID" as const,
        invoice: INVOICE,
        version: 2,
      }),
    );
    show({
      api: fakeApi({ get: vi.fn(() => Promise.resolve(TODAY_STAY)), step }),
      capabilities: new Set([...DESK, "payments.record"]),
    });
    go("#/shortstays/st:b-1");
    expect(await screen.findByText("Not billed yet")).toBeInTheDocument();
    // A walk-in cannot be marked paid on a booking site.
    expect(
      screen.queryByRole("button", { name: "Paid on the booking site" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Make the Invoice" }));
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "bill", { version: 1 });
    expect(
      await screen.findByRole("link", { name: "Open Invoice INV-000123" }),
    ).toHaveAttribute("href", "#/invoices/inv%3Ai-1");
    expect(
      screen.getByRole("link", { name: /Receive payment/ }),
    ).toHaveAttribute("href", "#/payments/receive%3Ac-1");
    expect(screen.getByText("Not paid")).toBeInTheDocument();
  });

  it("TEST-FE-1607 takes a card hold without the card number, then checks in when all is ready", async () => {
    let now: Booking = { ...TODAY_STAY, payment: "PAID", invoice: INVOICE };
    const step = vi.fn(
      (_: string, __: string, which: string, body: unknown) => {
        if (which === "deposit")
          now = {
            ...now,
            deposit: {
              ...DEPOSIT,
              kind: "CARD_HOLD",
              hold_reference: "HOLD-7781",
              card_last4: "1234",
            },
          };
        if (which === "check-in") {
          expect(body).toEqual({
            version: 1,
            id_copy_made: true,
            house_rules_signed: true,
          });
          now = { ...now, status: "CHECKED_IN", version: 2 };
        }
        return Promise.resolve(now);
      },
    );
    show({ api: fakeApi({ get: vi.fn(() => Promise.resolve(now)), step }) });
    go("#/shortstays/st:b-1");
    const checkIn = within(
      await screen.findByRole("region", { name: "Check-in" }),
    );
    const button = checkIn.getByRole("button", { name: "Check in" });
    expect(button).toBeDisabled();
    expect(checkIn.getByText("The deposit is taken").closest("li")).toHaveClass(
      "ss-todo",
    );
    fireEvent.click(screen.getByLabelText("Card hold"));
    const take = screen.getByRole("button", { name: "Take the deposit" });
    expect(take).toBeDisabled();
    expect(
      screen.getByText("Never enter the card number."),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Hold reference/), {
      target: { value: " HOLD-7781 " },
    });
    fireEvent.change(screen.getByLabelText(/last 4 digits/), {
      target: { value: "1234" },
    });
    fireEvent.click(take);
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "deposit", {
      kind: "CARD_HOLD",
      hold_reference: "HOLD-7781",
      card_last4: "1234",
    });
    expect(await screen.findByText(/•••• 1234/)).toBeInTheDocument();
    const ready = within(screen.getByRole("region", { name: "Check-in" }));
    expect(ready.getByText("The deposit is taken").closest("li")).toHaveClass(
      "ss-ok",
    );
    fireEvent.click(
      ready.getByLabelText("I made a copy of the ID or passport"),
    );
    expect(ready.getByRole("button", { name: "Check in" })).toBeDisabled();
    fireEvent.click(ready.getByLabelText("The guest signed the house rules"));
    fireEvent.click(ready.getByRole("button", { name: "Check in" }));
    expect(await screen.findByText("Checked in")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Check-in" })).toBeNull();
    expect(
      screen.getByRole("button", { name: /Check out/ }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1608 shows a stale screen as it is now and says why", async () => {
    const get = vi.fn(() =>
      Promise.resolve({
        ...TODAY_STAY,
        payment: "UNPAID" as const,
        invoice: INVOICE,
      }),
    );
    show({
      api: fakeApi({
        get: vi.fn().mockResolvedValueOnce(TODAY_STAY).mockImplementation(get),
        step: vi.fn(() => Promise.reject(new ShortStaysError(412))),
      }),
    });
    go("#/shortstays/st:b-1");
    fireEvent.click(
      await screen.findByRole("button", { name: "Make the Invoice" }),
    );
    expect(
      await screen.findByText(
        "This booking changed meanwhile. It is shown as it is now.",
      ),
    ).toBeInTheDocument();
    expect(await screen.findByText("Not paid")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Make the Invoice" }),
    ).toBeNull();
  });

  it("TEST-FE-1609 the room check reports problems as Problem reports, with no cost", async () => {
    const out = checkedOut();
    const reported = checkedOut({
      room_check: ROOM_DONE,
      problems: [PROBLEM],
      damage_due: true,
    });
    const step = vi.fn(() => Promise.resolve(reported));
    const problemTypes = vi.fn(() => Promise.resolve(PROBLEM_TYPES));
    show({
      api: fakeApi({
        get: vi.fn(() => Promise.resolve(out)),
        step,
        problemTypes,
      }),
      capabilities: new Set([
        ...DESK,
        "short_stays.housekeeping",
        "problem_reports.read",
        "problem_reports.add",
      ]),
    });
    go("#/shortstays/st:b-1");
    fireEvent.click(
      await screen.findByRole("button", { name: "Report a problem" }),
    );
    expect(problemTypes).toHaveBeenCalledWith("p-1");
    // The room check never asks for money.
    expect(screen.queryByLabelText(/Cost/)).toBeNull();
    expect(screen.queryByLabelText(/Amount/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Unit check done/ }));
    expect(screen.getByText("Pick the type of problem.")).toBeInTheDocument();
    expect(screen.getByText("Say what is wrong.")).toBeInTheDocument();
    expect(step).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Type 1/), {
      target: { value: "pt-1" },
    });
    fireEvent.change(screen.getByLabelText(/What is wrong 1/), {
      target: { value: " Lamp broken " },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Urgent" }));
    // A second problem of a type that is always urgent, then removed again.
    fireEvent.click(screen.getByRole("button", { name: "Report a problem" }));
    fireEvent.change(screen.getByLabelText(/Type 2/), {
      target: { value: "pt-2" },
    });
    const urgent = screen.getAllByRole("checkbox", { name: "Urgent" });
    expect(urgent[1]).toBeChecked();
    expect(urgent[1]).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove 2" }));
    expect(screen.queryByLabelText(/Type 2/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Unit check done/ }));
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "room-check", {
      problems: [
        { problem_type_id: "pt-1", description: "Lamp broken", urgent: true },
      ],
    });
    // The problem shows on the booking and opens its Problem report.
    expect(
      await screen.findByRole("link", { name: "UP260007" }),
    ).toHaveAttribute("href", "#/problems/pr%3Ar-1");
    // Without the right to bill damage: no decision form, and the deposit waits.
    expect(
      screen.getByText(
        "The damage charge is not decided yet. A person who bills damage decides it.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save the decision" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Return the deposit/ }),
    ).toBeNull();
  });

  it("TEST-FE-1610 charges the guest without an approval: from the deposit, then keeps it", async () => {
    const reported = checkedOut({
      room_check: ROOM_DONE,
      problems: [PROBLEM],
      damage_due: true,
    });
    const charged: Booking = {
      ...reported,
      damage_due: false,
      damage_decision: {
        outcome: "CHARGE",
        damage_id: "g-1",
        note: null,
        decided_at: "2026-11-04T05:00:00Z",
      },
      damages: [
        {
          damage_id: "g-1",
          description: "Broken lamp",
          amount_usd_cents: 8000,
          status: "APPROVED",
          decided_at: "2026-11-04T05:00:00Z",
          decision_note: null,
          from_deposit_usd_cents: 5000,
          invoice_id: "i-2",
          invoice_number: "INV-000124",
        },
      ],
    };
    const step = vi
      .fn()
      .mockResolvedValueOnce(charged)
      .mockResolvedValueOnce({
        ...charged,
        deposit: { ...DEPOSIT, status: "KEPT" as const, kept_usd_cents: 5000 },
      });
    show({
      api: fakeApi({ get: vi.fn(() => Promise.resolve(reported)), step }),
      capabilities: new Set([...DESK, "damage_charges.bill"]),
    });
    go("#/shortstays/st:b-1");
    expect(
      await screen.findByText(
        "Decide the damage charge. The deposit waits until then.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "The deposit ends after check-out and the Unit check, once the damage charge is decided.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Return the deposit/ }),
    ).toBeNull();
    // Charge the guest is chosen first; what for starts from the problems, and it needs both.
    const what = screen.getByLabelText(/What the guest pays for/);
    expect(what).toHaveValue("Lamp broken");
    fireEvent.change(what, { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Save the decision" }));
    expect(
      screen.getByText("Say what the guest pays for."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Enter the cost in dollars, for example 80 or 80.50."),
    ).toBeInTheDocument();
    expect(step).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/What the guest pays for/), {
      target: { value: "Broken lamp" },
    });
    fireEvent.change(screen.getByLabelText(/Amount/), {
      target: { value: "80" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save the decision" }));
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "damage", {
      charge: true,
      description: "Broken lamp",
      amount_usd_cents: 8000,
    });
    expect(
      await screen.findByText(/\$50\.00 from the deposit/),
    ).toBeInTheDocument();
    expect(screen.getByText("Charged")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Invoice INV-000124 for the rest" }),
    ).toHaveAttribute("href", "#/invoices/inv%3Ai-2");
    expect(
      screen.queryByRole("button", { name: "Save the decision" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Keep $50.00 for damage, return $0.00",
      }),
    );
    expect(step).toHaveBeenLastCalledWith("p-1", "b-1", "deposit/end", null);
    expect(await screen.findByText(/Kept \$50\.00/)).toBeInTheDocument();
  });

  it("TEST-FE-2050 a room check without the right to add a Problem report reports nothing", async () => {
    const problemTypes = vi.fn(() => Promise.resolve(PROBLEM_TYPES));
    const step = vi.fn(() =>
      Promise.resolve(checkedOut({ room_check: ROOM_DONE })),
    );
    show({
      api: fakeApi({
        get: vi.fn(() => Promise.resolve(checkedOut())),
        step,
        problemTypes,
      }),
      capabilities: new Set([...DESK, "short_stays.housekeeping"]),
    });
    go("#/shortstays/st:b-1");
    expect(
      await screen.findByText(
        "To report a problem, your account needs the right to add a Problem report.",
      ),
    ).toBeInTheDocument();
    expect(problemTypes).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Report a problem" }),
    ).toBeNull();
    fireEvent.change(screen.getByLabelText("Note"), {
      target: { value: "All fine" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Unit check done/ }));
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "room-check", {
      note: "All fine",
    });
  });

  it("TEST-FE-2051 No charge returns the whole deposit", async () => {
    const reported = checkedOut({
      room_check: ROOM_DONE,
      problems: [{ ...PROBLEM, urgent: false }],
      damage_due: true,
    });
    const decided: Booking = {
      ...reported,
      damage_due: false,
      damage_decision: {
        outcome: "NO_CHARGE",
        damage_id: null,
        note: "Normal wear",
        decided_at: "2026-11-04T05:00:00Z",
      },
    };
    const step = vi.fn(() => Promise.resolve(decided));
    show({
      api: fakeApi({ get: vi.fn(() => Promise.resolve(reported)), step }),
      capabilities: new Set([...DESK, "damage_charges.bill"]),
      language: "km",
    });
    go("#/shortstays/st:b-1");
    // The problem's type shows in Khmer.
    expect(await screen.findByText(/គ្រឿងសង្ហារិម/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "មិនគិតថ្លៃ" }));
    expect(screen.queryByLabelText(/ចំនួនទឹកប្រាក់/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/កំណត់ចំណាំ \(បើចង់\)/), {
      target: { value: " Normal wear " },
    });
    fireEvent.click(screen.getByRole("button", { name: "រក្សាទុកការសម្រេច" }));
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "damage", {
      charge: false,
      note: "Normal wear",
    });
    expect(await screen.findByText("មិនគិតថ្លៃការខូចខាត។")).toBeInTheDocument();
    expect(screen.getByText("Normal wear")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "ប្រគល់ប្រាក់កក់វិញ" }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2052 a damage charge waiting from before is decided by the person who bills damage", async () => {
    const damage = {
      damage_id: "g-1",
      description: "Broken lamp",
      amount_usd_cents: 8000,
      status: "WAITING" as const,
      decided_at: null,
      decision_note: null,
      from_deposit_usd_cents: 0,
      invoice_id: null,
      invoice_number: null,
    };
    const waiting = checkedOut({ room_check: ROOM_DONE, damages: [damage] });
    const decide = vi.fn(() => Promise.resolve(waiting));
    // The old approve right alone no longer decides it.
    show({
      api: fakeApi({ get: vi.fn(() => Promise.resolve(waiting)), decide }),
      capabilities: new Set([...DESK, "short_stays.approve"]),
    });
    go("#/shortstays/st:b-1");
    expect(await screen.findByText("Waits for a decision")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "No charge" })).toBeNull();
    cleanup();
    show({
      api: fakeApi({ get: vi.fn(() => Promise.resolve(waiting)), decide }),
      capabilities: new Set([...DESK, "damage_charges.bill"]),
    });
    go("#/shortstays/st:b-1");
    fireEvent.click(await screen.findByRole("button", { name: "No charge" }));
    expect(screen.getByText("No charge says why.")).toBeInTheDocument();
    expect(decide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Charge the guest" }));
    expect(decide).toHaveBeenCalledWith("p-1", "g-1", { approve: true });
  });

  it("TEST-FE-2053 the Bookings list shows stays waiting for a damage decision to the person who bills damage", async () => {
    const damageDue = vi.fn(() =>
      Promise.resolve([
        {
          booking_id: "b-1",
          booking_number: "ST260001",
          guest_name: "Lim Dara",
          unit_number: "U501",
          problem_count: 2,
        },
      ]),
    );
    show({ api: fakeApi({ damageDue }) });
    fireEvent.click(await screen.findByRole("link", { name: "Bookings" }));
    await screen.findByRole("table");
    expect(damageDue).not.toHaveBeenCalled();
    cleanup();
    show({
      api: fakeApi({ damageDue }),
      capabilities: new Set([...DESK, "damage_charges.bill"]),
    });
    fireEvent.click(await screen.findByRole("link", { name: "Bookings" }));
    const title =
      "1 stay(s) wait for a damage decision. Open each booking and choose Charge the guest or No charge.";
    const due = await screen.findByRole("region", { name: title });
    expect(damageDue).toHaveBeenCalledWith("p-1");
    expect(within(due).getByRole("link", { name: "ST260001" })).toHaveAttribute(
      "href",
      "#/shortstays/st%3Ab-1",
    );
    expect(
      within(due).getByText(/Lim Dara, U501: problems 2/),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1611 adds a late check-out and shows its own Invoice once the stay is billed", async () => {
    const billed: Booking = {
      ...TODAY_STAY,
      payment: "PAID",
      invoice: INVOICE,
    };
    const step = vi.fn(() =>
      Promise.resolve({
        ...billed,
        payment: "UNPAID" as const,
        late_check_out: true,
        version: 2,
        extra_invoices: [
          {
            invoice_id: "i-3",
            invoice_number: "INV-000125",
            status: "UNPAID",
            kind: "LATE_CHECK_OUT" as const,
            total_usd_cents: 500,
          },
        ],
      }),
    );
    show({
      api: fakeApi({ get: vi.fn(() => Promise.resolve(billed)), step }),
    });
    go("#/shortstays/st:b-1");
    expect(
      await screen.findByText("Check-in from 14:00, check-out by 12:00"),
    ).toBeInTheDocument();
    expect(screen.getByText("$5.00 each for this stay.")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Add late check-out (until 18:00)" }),
    );
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "fee", {
      version: 1,
      kind: "LATE_CHECK_OUT",
    });
    expect(
      await screen.findByRole("link", {
        name: "Late check-out: Invoice INV-000125",
      }),
    ).toHaveAttribute("href", "#/invoices/inv%3Ai-3");
    expect(
      screen.getByText("Late check-out added (until 18:00)"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Add late check-out/ }),
    ).toBeNull();
    // Still one early check-in to offer before the guest is in.
    expect(
      screen.getByRole("button", { name: "Add early check-in" }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1612 prices an extension before the desk extends the stay", async () => {
    const price = vi.fn(() =>
      Promise.resolve({ ...price0(), total_usd_cents: 12180 }),
    );
    const step = vi.fn(() =>
      Promise.resolve({
        ...TODAY_STAY,
        check_out_on: "2026-11-10",
        nights: 6,
        total_usd_cents: 12180,
        version: 2,
      }),
    );
    show({
      api: fakeApi({
        get: vi.fn(() => Promise.resolve(TODAY_STAY)),
        price,
        step,
      }),
    });
    go("#/shortstays/st:b-1");
    const card = within(
      await screen.findByRole("region", { name: "Extend the stay" }),
    );
    // The first day offered is the day after the check-out day.
    await waitFor(() => {
      expect(price).toHaveBeenCalledWith(
        "p-1",
        "u-501",
        "2026-11-04",
        "2026-11-08",
      );
    });
    fireEvent.change(card.getByLabelText("New check-out day"), {
      target: { value: "2026-11-10" },
    });
    await waitFor(() => {
      expect(price).toHaveBeenLastCalledWith(
        "p-1",
        "u-501",
        "2026-11-04",
        "2026-11-10",
      );
    });
    expect(
      await card.findByText("New total $121.80: $60.90 more."),
    ).toBeInTheDocument();
    fireEvent.click(card.getByRole("button", { name: /Extend/ }));
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "extend", {
      version: 1,
      check_out_on: "2026-11-10",
    });
    expect(await screen.findByText("6 nights")).toBeInTheDocument();
  });

  it("TEST-FE-1613 (DL-242) lists the day's tasks with what happened as text and no buttons; the cleaner reports in Telegram", async () => {
    const base = {
      kind: "DAILY_CLEAN" as const,
      task_on: "2026-11-04",
      status: "TO_DO" as const,
      note: null,
      done_at: null,
      booking_id: "b-1",
      booking_number: "ST260001",
      guest_name: "Lim Dara",
      late: false,
      assigned_to: null,
      assigned_name: null,
      done_by_name: null,
      problem_found_at: null,
      problem_found_by_name: null,
    };
    const day: CleaningDay = {
      day: "2026-11-04",
      today: "2026-11-04",
      tasks: [
        { ...base, task_id: "t-1", unit_id: "u-501", unit_number: "U501" },
        {
          ...base,
          task_id: "t-2",
          kind: "ROOM_CHECK",
          task_on: "2026-11-03",
          late: true,
          unit_id: "u-503",
          unit_number: "U503",
          booking_id: "b-9",
          assigned_to: "e-1",
          assigned_name: "Chan Thida",
        },
        {
          ...base,
          task_id: "t-3",
          status: "DONE",
          unit_id: "u-505",
          unit_number: "U505",
          done_by_name: "Sok Mony",
        },
        {
          ...base,
          task_id: "t-4",
          status: "SKIPPED",
          note: "Guest did not open the door",
          unit_id: "u-506",
          unit_number: "U506",
          done_by_name: "Sok Mony",
        },
      ],
      cleaners: [],
    };
    const cleaning = vi.fn(() => Promise.resolve(day));
    show({
      api: fakeApi({ cleaning }),
      capabilities: new Set([...DESK, "short_stays.housekeeping"]),
    });
    fireEvent.click(await screen.findByRole("link", { name: "Housekeeping" }));
    expect(await screen.findByText("U501")).toBeInTheDocument();
    expect(cleaning).toHaveBeenCalledWith("p-1", "2026-11-04");
    expect(screen.getByText("2 to do")).toBeInTheDocument();
    expect(screen.getByText("Due 03/11/2026")).toBeInTheDocument();
    expect(screen.getByText("Unit check")).toBeInTheDocument();
    expect(screen.getByText("Waiting for a cleaner")).toBeInTheDocument();
    expect(
      screen.getByText("Waiting for Chan Thida in Telegram"),
    ).toBeInTheDocument();
    expect(screen.getByText("Cleaned by Sok Mony")).toBeInTheDocument();
    expect(
      screen.getByText("Not cleaned: Guest did not open the door"),
    ).toBeInTheDocument();
    // Owner 16/11/2026: no Cleaned, Not cleaned today or Do the Unit check buttons.
    const open = screen.getByRole("list", { name: "Housekeeping" });
    expect(within(open).queryByRole("button")).toBeNull();
    expect(within(open).queryByRole("link")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Next day/ }));
    await waitFor(() => {
      expect(cleaning).toHaveBeenLastCalledWith("p-1", "2026-11-05");
    });
  });

  it("TEST-FE-2264 (DL-242) a Unit check where the cleaner found a problem asks the front desk to write it on the booking, and a cleaner with no Telegram is told in person", async () => {
    const day: CleaningDay = {
      day: "2026-11-04",
      today: "2026-11-04",
      tasks: [
        {
          task_id: "t-2",
          kind: "ROOM_CHECK",
          task_on: "2026-11-04",
          status: "TO_DO",
          note: null,
          done_at: null,
          unit_id: "u-503",
          unit_number: "U503",
          booking_id: "b-9",
          booking_number: "ST260009",
          guest_name: "Meas Rina",
          late: false,
          assigned_to: "e-1",
          assigned_name: "Chan Thida",
          done_by_name: null,
          problem_found_at: "2026-11-04T03:00:00Z",
          problem_found_by_name: "Chan Thida",
        },
        {
          task_id: "t-5",
          kind: "DAILY_CLEAN",
          task_on: "2026-11-04",
          status: "TO_DO",
          note: null,
          done_at: null,
          unit_id: "u-505",
          unit_number: "U505",
          booking_id: "b-5",
          booking_number: "ST260005",
          guest_name: "Lim Dara",
          late: false,
          assigned_to: "e-2",
          assigned_name: "Sok Mony",
          done_by_name: null,
          problem_found_at: null,
          problem_found_by_name: null,
        },
      ],
      cleaners: [
        {
          employee_id: "e-2",
          name: "Sok Mony",
          name_km: "សុខ មុនី",
          telegram: false,
        },
      ],
    };
    show({
      api: fakeApi({ cleaning: vi.fn(() => Promise.resolve(day)) }),
      capabilities: new Set([...DESK, "short_stays.housekeeping"]),
    });
    fireEvent.click(await screen.findByRole("link", { name: "Housekeeping" }));
    expect(
      await screen.findByText("Problem found by Chan Thida"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Write the problem on the booking" }),
    ).toHaveAttribute("href", "#/shortstays/st%3Ab-9");
    // A cleaner the Staff bot cannot reach is told in person.
    expect(
      screen.getByText("Sok Mony has no Telegram: tell them in person"),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1614 cancels with a reason and says the money comes back as credit", async () => {
    const early: Booking = {
      ...BOOKING,
      check_in_on: "2026-11-10",
      check_out_on: "2026-11-12",
      free_cancel_until: "2026-11-08",
      payment: "PAID",
      invoice: INVOICE,
    };
    const step = vi.fn(() =>
      Promise.resolve({
        ...early,
        status: "CANCELLED" as const,
        cancel_reason: "Flight changed",
        version: 2,
        cancellation: {
          kind: "CANCELLED" as const,
          free: true,
          paid_usd_cents: 6090,
          back_usd_cents: 6090,
          kept_usd_cents: 0,
        },
      }),
    );
    show({
      api: fakeApi({ get: vi.fn(() => Promise.resolve(early)), step }),
      capabilities: new Set([...DESK, "customers.read"]),
    });
    go("#/shortstays/st:b-1");
    const card = within(await screen.findByRole("region", { name: "Cancel" }));
    expect(
      card.getByText(
        "Free cancel until 08/11/2026 at 23:59: the money paid comes back.",
      ),
    ).toBeInTheDocument();
    // Not the check-in day yet: no "did not come".
    expect(
      card.queryByRole("button", { name: "The guest did not come" }),
    ).toBeNull();
    fireEvent.click(card.getByRole("button", { name: "Cancel the booking" }));
    expect(card.getByText("Say why.")).toBeInTheDocument();
    expect(step).not.toHaveBeenCalled();
    fireEvent.change(card.getByLabelText(/Why/), {
      target: { value: "Flight changed" },
    });
    fireEvent.click(card.getByRole("button", { name: "Cancel the booking" }));
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "cancel", {
      version: 1,
      reason: "Flight changed",
    });
    expect(
      await screen.findByText(
        "$60.90 is now the guest's Credit. Give it back with Refund below.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Cancel" })).toBeNull();
    expect(
      screen.getByRole("link", { name: "Open the guest's credit" }),
    ).toHaveAttribute("href", "#/customers/c-1");
  });

  it("TEST-FE-1615 gives credit after a late cancel, up to the money kept", async () => {
    const late: Booking = {
      ...BOOKING,
      status: "NO_SHOW",
      cancel_reason: "Did not come",
      payment: "PAID",
      invoice: INVOICE,
      cancellation: {
        kind: "NO_SHOW",
        free: false,
        paid_usd_cents: 6090,
        back_usd_cents: 0,
        kept_usd_cents: 6090,
      },
    };
    const step = vi.fn(() =>
      Promise.resolve({
        ...late,
        credit: {
          amount_usd_cents: 2000,
          use_by: "2027-05-04",
          note: "Sick",
          left_usd_cents: 2000,
          ended: null,
        },
      }),
    );
    show({
      api: fakeApi({ get: vi.fn(() => Promise.resolve(late)), step }),
      capabilities: new Set([...DESK, "short_stays.credit"]),
    });
    go("#/shortstays/st:b-1");
    expect(await screen.findByText("$60.90 is kept.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Credit \(US\$\)/), {
      target: { value: "70" },
    });
    fireEvent.change(screen.getByLabelText(/^Why/), {
      target: { value: "Sick" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Give credit" }));
    expect(
      screen.getByText("Enter an amount up to $60.90."),
    ).toBeInTheDocument();
    expect(step).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Credit \(US\$\)/), {
      target: { value: "20" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Give credit" }));
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "credit", {
      amount_usd_cents: 2000,
      note: "Sick",
    });
    expect(
      await screen.findByText("$20.00 credit, to use by 04/05/2027."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Give credit" })).toBeNull();
  });

  it("TEST-FE-1628 ends a late-cancel credit after its use-by day", async () => {
    const late: Booking = {
      ...BOOKING,
      status: "NO_SHOW",
      cancel_reason: "Did not come",
      payment: "PAID",
      invoice: INVOICE,
      cancellation: {
        kind: "NO_SHOW",
        free: false,
        paid_usd_cents: 6090,
        back_usd_cents: 0,
        kept_usd_cents: 6090,
      },
      credit: {
        amount_usd_cents: 2000,
        use_by: "2026-10-31",
        note: "Sick",
        left_usd_cents: 1500,
        ended: null,
      },
    };
    const step = vi.fn(() =>
      Promise.resolve({
        ...late,
        credit: {
          ...late.credit,
          left_usd_cents: 0,
          ended: {
            left_usd_cents: 1500,
            invoice_id: "i-9",
            invoice_number: "INV-260009",
            at: "2026-11-04T03:00:00Z",
          },
        },
      } as Booking),
    );
    const creditsDue = vi.fn(() =>
      Promise.resolve([
        {
          booking_id: "b-1",
          booking_number: "ST260001",
          guest_name: "Meas Rina",
          use_by: "2026-10-31",
          left_usd_cents: 1500,
        },
      ]),
    );
    // Without the credit right: no list of credits and no End credit.
    show({ api: fakeApi({ creditsDue }) });
    fireEvent.click(await screen.findByRole("link", { name: "Bookings" }));
    await screen.findByRole("table");
    expect(creditsDue).not.toHaveBeenCalled();
    cleanup();
    show({
      api: fakeApi({
        creditsDue,
        get: vi.fn(() => Promise.resolve(late)),
        step,
      }),
      capabilities: new Set([...DESK, "short_stays.credit"]),
    });
    fireEvent.click(await screen.findByRole("link", { name: "Bookings" }));
    expect(
      await screen.findByText(
        "1 guest credit(s) passed the use-by day. Open each booking and end the credit.",
      ),
    ).toBeInTheDocument();
    const due = screen.getByRole("region", {
      name: "1 guest credit(s) passed the use-by day. Open each booking and end the credit.",
    });
    expect(within(due).getByRole("link", { name: "ST260001" })).toHaveAttribute(
      "href",
      "#/shortstays/st%3Ab-1",
    );
    go("#/shortstays/st:b-1");
    expect(await screen.findByText("$15.00 left to use.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "End credit" }));
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "credit/end", null);
    expect(
      await screen.findByText(
        "Credit ended: $15.00 became income (Invoice INV-260009).",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "End credit" })).toBeNull();
  });

  it("TEST-FE-1616 links the guest's Lease draft for $50 off the first month", async () => {
    const inside: Booking = {
      ...BOOKING,
      status: "CHECKED_IN",
      payment: "PAID",
      invoice: INVOICE,
      lease_drafts: [
        {
          lease_id: "l-9",
          unit_number: "U503",
          start_date: "2026-12-01",
          monthly_rent_usd_cents: 40500,
        },
      ],
    };
    const step = vi.fn(() =>
      Promise.resolve({
        ...inside,
        lease_drafts: [],
        lease_offer: {
          lease_id: "l-9",
          off_usd_cents: 5000,
          lease_status: "DRAFTED",
          start_date: "2026-12-01",
          unit_number: "U503",
        },
      }),
    );
    show({
      api: fakeApi({ get: vi.fn(() => Promise.resolve(inside)), step }),
    });
    go("#/shortstays/st:b-1");
    expect(
      await screen.findByRole("heading", { name: "Change to a Lease" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New Lease" })).toHaveAttribute(
      "href",
      "#/leases/new",
    );
    expect(screen.getByLabelText("Lease draft")).toHaveValue("l-9");
    fireEvent.click(screen.getByRole("button", { name: "Link the Lease" }));
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "lease", {
      lease_id: "l-9",
    });
    expect(
      await screen.findByText(
        "Linked to the Lease for U503: $50.00 off the first month.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open the Lease" }),
    ).toHaveAttribute("href", "#/leases/l-9");
  });

  it("TEST-FE-1618 shows a booking site's nights, and a clash with our own booking", async () => {
    const held = (from: string, days: number): StayCalendar => {
      const found = calendar(from, days);
      return {
        ...found,
        units: found.units.map((unit) =>
          unit.unit_id !== "u-501"
            ? unit
            : {
                ...unit,
                site_holds: [
                  {
                    hold_id: "h-1",
                    site_name: "Agoda",
                    start_on: "2026-11-07",
                    end_on: "2026-11-10",
                    clash: true,
                  },
                ],
              },
        ),
      };
    };
    show({
      api: fakeApi({
        calendar: vi.fn((_: string, from: string, days: number) =>
          Promise.resolve(held(from, days)),
        ),
      }),
    });
    const table = await screen.findByRole("table");
    const u501 = within(table).getByRole("row", { name: /U501/ });
    // 07/11 is our guest's last night and Agoda's first: a clash.
    const clash = within(u501).getAllByRole("cell")[2];
    expect(clash).toHaveClass("ss-clash");
    expect(clash).toHaveAttribute(
      "title",
      "Agoda also has these nights: check both bookings.",
    );
    // Then Agoda's own nights, one bar closed for every other booking.
    expect(within(u501).getAllByText("Agoda")).toHaveLength(1);
  });

  it("TEST-FE-1619 sets up a booking site's calendar link and turns it off", async () => {
    const link = {
      calendar_id: "c-1",
      unit_id: "u-501",
      unit_number: "U501",
      site_name: "Agoda",
      import_url: "https://agoda.example/ical/1",
      active: true,
      last_read_at: "2026-11-04T03:00:00Z",
      last_read_ok: false,
      last_error: "The site answered 404",
      version: 2,
      holds: 0,
    };
    const siteCalendars = vi.fn(() => Promise.resolve([link]));
    const saveSiteCalendar = vi.fn(() => Promise.resolve(link));
    // Owner 13/11/2026 evening: the links are a Settings tab now (SettingsPage).
    render(
      <SiteCalendars
        api={fakeApi({ siteCalendars, saveSiteCalendar })}
        language="en"
        propertyId="p-1"
        today="2026-11-04"
      />,
    );
    expect(
      await screen.findByText("The site answered 404"),
    ).toBeInTheDocument();
    expect(screen.getByText("Could not read")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    expect(
      screen.getByText(
        "Choose the room and the site, and paste a link that starts with https://.",
      ),
    ).toBeInTheDocument();
    expect(saveSiteCalendar).not.toHaveBeenCalled();
    fireEvent.change(byId("sc-unit"), {
      target: { value: "u-503" },
    });
    fireEvent.change(byId("sc-site"), {
      target: { value: "Airbnb" },
    });
    fireEvent.change(byId("sc-url"), {
      target: { value: " https://airbnb.example/cal.ics " },
    });
    const reads = siteCalendars.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    expect(saveSiteCalendar).toHaveBeenCalledWith("p-1", {
      unit_id: "u-503",
      site_name: "Airbnb",
      import_url: "https://airbnb.example/cal.ics",
      active: true,
    });
    await waitFor(() => {
      expect(siteCalendars).toHaveBeenCalledTimes(reads + 1);
    });
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(saveSiteCalendar).toHaveBeenLastCalledWith("p-1", {
      calendar_id: "c-1",
      version: 2,
      site_name: "Agoda",
      import_url: "https://agoda.example/ical/1",
      active: false,
    });
  });

  it("TEST-FE-1620 hides Booking sites without the approve right", async () => {
    show();
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Online/ })).toBeNull();
  });

  it("TEST-FE-1621 warns that a booking site holds the nights, except for that site's own guest", async () => {
    go("#/shortstays/new:u-503:2026-11-06");
    const hold = {
      hold_id: "h-1",
      site_name: "Agoda",
      start_on: "2026-11-06",
      end_on: "2026-11-08",
      clash: false,
    };
    show({
      api: fakeApi({
        price: vi.fn(() => Promise.resolve(price0({ site_holds: [hold] }))),
      }),
    });
    const warning =
      "Booked on Agoda, 06/11/2026 to 08/11/2026. Only a booking from Agoda may take these nights.";
    expect(await screen.findByText(warning)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Booked by/), {
      target: { value: "BOOKING_SITE" },
    });
    fireEvent.change(byId("sb-site"), {
      target: { value: "Agoda" },
    });
    await waitFor(() => {
      expect(screen.queryByText(warning)).toBeNull();
    });
  });

  it("TEST-FE-1622 shows the guest's history and notes, and adds a problem-guest note", async () => {
    const history = guestHistory({
      stays: [
        {
          booking_id: "b-0",
          booking_number: "ST250009",
          unit_number: "U503",
          check_in_on: "2025-12-01",
          check_out_on: "2025-12-03",
          status: "CHECKED_OUT",
          source: "WALK_IN",
          site_name: null,
          total_usd_cents: 5200,
        },
      ],
      stays_done: 1,
      nights_done: 2,
      spent_usd_cents: 5200,
      returning: true,
    });
    const addGuestNote = vi.fn(() =>
      Promise.resolve({
        ...history,
        problem_guest: true,
        notes: [
          {
            note: "Loud music at night",
            problem_guest: true,
            created_at: "2026-11-04T04:00:00Z",
            booking_number: "ST260001",
          },
        ],
      }),
    );
    show({
      api: fakeApi({
        get: vi.fn(() =>
          Promise.resolve({ ...BOOKING, returning_guest: true }),
        ),
        guest: vi.fn(() => Promise.resolve(history)),
        addGuestNote,
      }),
    });
    go("#/shortstays/st:b-1");
    expect(
      await screen.findByText("1 stay done · 2 nights · $52.00 spent"),
    ).toBeInTheDocument();
    expect(screen.getByText("Returning guest")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ST250009" })).toHaveAttribute(
      "href",
      "#/shortstays/st%3Ab-0",
    );
    expect(screen.getByText("No notes yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    expect(screen.getByText("Write the note first.")).toBeInTheDocument();
    expect(addGuestNote).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("New note"), {
      target: { value: " Loud music at night " },
    });
    fireEvent.click(screen.getByLabelText(/^Problem guest/));
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    expect(addGuestNote).toHaveBeenCalledWith("p-1", BOOKING.customer_id, {
      note: "Loud music at night",
      problem_guest: true,
      booking_id: "b-1",
    });
    expect(await screen.findByText("Loud music at night")).toBeInTheDocument();
    expect(screen.getAllByText("Problem guest").length).toBeGreaterThan(0);
  });

  it("TEST-FE-1623 lets only the Owner or Manager give an extra discount with a reason", async () => {
    const step = vi.fn(() => Promise.resolve(BOOKING));
    show({ api: fakeApi({ step }) });
    go("#/shortstays/st:b-1");
    expect(
      await screen.findByRole("heading", { name: "Payment" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Extra discount" }),
    ).toBeNull();
    cleanup();
    show({
      api: fakeApi({ step }),
      capabilities: new Set([...DESK, "short_stays.approve"]),
    });
    go("#/shortstays/st:b-1");
    expect(
      await screen.findByRole("heading", { name: "Extra discount" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Give the discount" }));
    expect(
      screen.getByText("Enter an amount less than the stay and a reason."),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Discount ($)"), {
      target: { value: "10" },
    });
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: " Stayed last year " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Give the discount" }));
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "discount", {
      version: BOOKING.version,
      amount_usd_cents: 1000,
      reason: "Stayed last year",
    });
  });

  it("TEST-FE-1624 asks for a review once after the check-out", async () => {
    const out: Booking = {
      ...BOOKING,
      status: "CHECKED_OUT",
      payment: "PAID",
      invoice: INVOICE,
      source: "BOOKING_SITE",
      site_name: "Agoda",
    };
    const step = vi.fn(() =>
      Promise.resolve({ ...out, review_asked_at: "2026-11-04T05:00:00Z" }),
    );
    show({ api: fakeApi({ get: vi.fn(() => Promise.resolve(out)), step }) });
    go("#/shortstays/st:b-1");
    expect(
      await screen.findByRole("heading", { name: "Ask for a review" }),
    ).toBeInTheDocument();
    expect(
      screen.getByDisplayValue(
        "Thank you for staying with CHETANA Residence, Lim! If you liked your stay, please leave us a short review on Google Maps: https://search.google.com/local/writereview?placeid=ChIJH87t_fRTCTER6g_sn780yZI",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mark as asked" }));
    expect(step).toHaveBeenCalledWith("p-1", "b-1", "review", null);
    expect(await screen.findByText(/^Review asked for on/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark as asked" })).toBeNull();
  });

  it("TEST-FE-2177 has no Quotes tab; New booking copies the price message for the guest and still keeps it as a quote", async () => {
    // Leasing batch (owner 13/11/2026): the Quotes tab is gone.
    show({ capabilities: new Set([...DESK, "short_stays.approve"]) });
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Quotes" })).toBeNull();
    cleanup();
    const made: StayQuote = {
      quote_id: "q-1",
      quote_number: "SQ260001",
      unit_id: "u-503",
      unit_number: "U503",
      unit_type: "ONE_BEDROOM",
      guest_name: "Sok Chenda",
      guest_contact: "@chenda",
      guest_count: 2,
      check_in_on: "2026-11-06",
      check_out_on: "2026-11-07",
      nights: 1,
      total_usd_cents: 2600,
      lines: LINES,
      made_on: "2026-11-04",
      check_in_time: 840,
      check_out_time: 720,
      deposit_usd_cents: 5000,
      month_only_usd_cents: 40500,
      monthly_rent_usd_cents: 26900,
    };
    const quote = vi.fn(() => Promise.resolve(made));
    go("#/shortstays/new:u-503:2026-11-06");
    show({ api: fakeApi({ quote }) });
    await screen.findByText("1 × night $26.00");
    const copy = screen.getByRole("button", { name: "Copy price message" });
    // Without a guest name there is no message yet.
    fireEvent.click(copy);
    expect(
      screen.getByText("Type the guest's name first."),
    ).toBeInTheDocument();
    expect(quote).not.toHaveBeenCalled();
    fireEvent.change(byId("sb-name"), { target: { value: " Sok Chenda " } });
    fireEvent.change(screen.getByLabelText(/^Phone/), {
      target: { value: "@chenda" },
    });
    fireEvent.change(byId("sb-guests"), { target: { value: "2" } });
    fireEvent.click(copy);
    expect(quote).toHaveBeenCalledWith("p-1", {
      unit_id: "u-503",
      guest_name: "Sok Chenda",
      guest_contact: "@chenda",
      guest_count: 2,
      check_in_on: "2026-11-06",
      check_out_on: "2026-11-07",
    });
    const message = await screen.findByDisplayValue(
      /^CHETANA Residence: quote SQ260001/,
    );
    expect((message as HTMLTextAreaElement).value).toContain(
      "06/11/2026 to 07/11/2026, 1 night\nTotal $26.00\nCheck-in from 14:00, check-out by 12:00.",
    );
    expect((message as HTMLTextAreaElement).value).toContain(
      "Staying longer? 1 month only: $405.00. A Lease of 6 or 12 months: $269.00 a month.",
    );
    // A change of guests makes the message out of date, so it goes.
    fireEvent.change(byId("sb-guests"), { target: { value: "3" } });
    expect(
      screen.queryByDisplayValue(/^CHETANA Residence: quote SQ260001/),
    ).toBeNull();
  });

  it("TEST-FE-1626 tells the desk about a returning guest's thank-you and a problem guest", async () => {
    go("#/shortstays/new:u-503:2026-11-06");
    const guest = vi.fn(() =>
      Promise.resolve(
        guestHistory({
          returning: true,
          problem_guest: true,
          notes: [
            {
              note: "Left without paying for drinks",
              problem_guest: true,
              created_at: "2026-10-01T04:00:00Z",
              booking_number: "ST250009",
            },
          ],
        }),
      ),
    );
    show({ api: fakeApi({ guest }) });
    await screen.findByText("1 × night $26.00");
    // Typing the phone shows the matching Customers (owner test 06/11/2026).
    fireEvent.change(screen.getByLabelText(/^Phone/), {
      target: { value: "010" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Choose" }));
    expect(
      await screen.findByText(
        "Returning guest: $3.00 thank-you comes off a direct booking.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Problem guest. Read the notes before you book: Left without paying for drinks",
      ),
    ).toBeInTheDocument();
    expect(guest).toHaveBeenCalledWith("p-1", "c-1");
  });

  it("TEST-FE-1627 shows the weekly report to the Manager and records a tenant's complaint", async () => {
    const complaint = vi.fn(() => Promise.resolve());
    const api = fakeApi({ complaint });
    // Owner 13/11/2026 evening: the report is in Reports now (ReportsPage), not a tab here.
    show({ capabilities: new Set([...DESK, "short_stays.approve"]) });
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Weekly report" })).toBeNull();
    cleanup();
    render(
      <WeekReportView
        api={api}
        language="en"
        may={() => true}
        propertyId="p-1"
        today="2026-11-04"
      />,
    );
    // Today is Wednesday 04/11: the week from Monday 02/11, no next week yet.
    expect(api.weekReport).toHaveBeenCalledWith("p-1", "2026-11-02");
    expect(
      await screen.findByText("21.4%", { selector: "b" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("3 of 14 unit-nights paid · before the test 40.0%"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("$53.90").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Next week" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Week before" }));
    expect(api.weekReport).toHaveBeenLastCalledWith("p-1", "2026-10-26");
    await screen.findByText("21.4%", { selector: "b" });
    fireEvent.click(screen.getByRole("button", { name: "Save complaint" }));
    expect(screen.getByText("Write what happened first.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("What happened"), {
      target: { value: " Noise after midnight " },
    });
    fireEvent.change(screen.getByLabelText("Tenant's Unit"), {
      target: { value: "u-501" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save complaint" }));
    expect(complaint).toHaveBeenCalledWith("p-1", {
      what: "Noise after midnight",
      unit_id: "u-501",
    });
  });

  it("TEST-FE-1605 speaks Khmer and hides New booking without the front-desk right", async () => {
    show({ capabilities: new Set(["short_stays.read"]), language: "km" });
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ប្រតិទិន" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /ការកក់ថ្មី/ })).toBeNull();
    expect(screen.getAllByText("ទំនេរ").length).toBeGreaterThan(0);
  });

  it("TEST-FE-2774 (UX-04, UX-05) Short stays draws its head with PageHeader: its views are the header's tab row, New booking is the head's filled button and no sub-line shows", async () => {
    show();
    await screen.findByRole("table");
    const tabs = screen.getByRole("navigation", { name: "Views" });
    expect(tabs).toHaveClass("shell-tabs");
    const head = tabs.closest("header");
    if (head === null) throw new Error("no page header");
    expect(head).toHaveClass("ui-pagehead");
    expect(
      within(tabs).getByRole("link", { name: "Calendar" }),
    ).toHaveAttribute("aria-current", "page");
    fireEvent.click(within(tabs).getByRole("link", { name: "Bookings" }));
    expect(
      within(tabs).getByRole("link", { name: "Bookings" }),
    ).toHaveAttribute("aria-current", "page");
    const add = within(head).getByRole("link", { name: "New booking" });
    expect(add).toHaveClass("ui-btn", "primary");
    expect(add.parentElement).toHaveClass("ui-pagehead-actions");
    // The sub-line was hidden before, so it is not shown (DL-389).
    expect(head.querySelector(".ui-pagehead-sub")).toBeNull();
  });

  it("TEST-FE-1629 shows the real reason when a booking is refused", () => {
    const refused = (detail: string) =>
      bookingRefusal("en", new ShortStaysError(409, detail));
    expect(
      refused("The Unit is already booked on one of these nights"),
    ).toMatch(/Someone has just booked/);
    expect(
      refused("The Unit cannot be booked for these nights: LEASE"),
    ).toMatch(/cannot be booked in this Unit/);
    expect(
      refused("The Unit has no monthly Rent to price a short stay from"),
    ).toMatch(/no monthly Rent/);
    expect(refused("The nights are booked on Agoda")).toBe(
      "This booking was not made: The nights are booked on Agoda",
    );
  });

  it("TEST-FE-1630 keeps a Unit without a monthly Rent out of a new booking", async () => {
    go("#/shortstays/new:u-503:2026-11-06");
    const api = fakeApi({
      calendar: vi.fn((_: string, from: string, days: number) => {
        const found = calendar(from, days);
        return Promise.resolve({
          ...found,
          units: found.units.map((unit) =>
            unit.unit_id === "u-501"
              ? { ...unit, monthly_rent_usd_cents: null }
              : unit,
          ),
        });
      }),
    });
    show({ api });
    const option = await screen.findByRole("option", {
      name: "U501 · Studio · no monthly Rent yet",
    });
    expect(option).toBeDisabled();
  });

  it("TEST-FE-1631 lists a guest who owes a stay Invoice in Receive payment", () => {
    const owed = (customer: string, status: string, cents: number) =>
      ({
        customer_id: customer,
        status,
        outstanding_balance: { minor_units: String(cents) },
      }) as unknown as InvoiceResource;
    const data = {
      invoices: [
        owed("guest", "UNPAID", 6090),
        owed("paid-guest", "PAID", 0),
        owed("draft-guest", "DRAFT", 6090),
      ],
      customerLeases: new Map([["tenant", "lease-1"]]),
    } as unknown as InvoicesData;
    expect(payerIds(data).sort()).toEqual(["guest", "tenant"]);
  });

  it("TEST-FE-1850 names a stay Invoice Short stay, not Miscellaneous", () => {
    const stay = {
      category: "MISCELLANEOUS_CHARGES" as const,
      short_stay: "SHORT_STAY" as const,
    };
    expect(ivt("en", invoiceType(stay))).toBe("Short stay");
    expect(ivt("km", invoiceType(stay))).toBe("ការស្នាក់នៅខ្លី");
    expect(
      ivt(
        "en",
        invoiceType({ category: "MISCELLANEOUS_CHARGES", short_stay: null }),
      ),
    ).toBe("Other charges");
    expect(pyt("en", "SHORT_STAY_DAMAGE")).toBe("Short-stay damage");
    expect(
      lineWords({
        kind: "INVOICE",
        invoiceId: "i-1",
        invoiceNumber: "INV260011",
        category: "SHORT_STAY",
        dueDate: null,
        depositType: null,
        amount: 6090,
      }),
    ).toEqual(["ថ្លៃស្នាក់នៅ", "Short stay", "INV260011"]);
  });

  it("TEST-FE-1852 gives the money back after a free cancel with the Refund button", async () => {
    const cancelled: Booking = {
      ...BOOKING,
      status: "CANCELLED",
      cancel_reason: "Flight changed",
      payment: "PAID",
      invoice: INVOICE,
      cancellation: {
        kind: "CANCELLED",
        free: true,
        paid_usd_cents: 4640,
        back_usd_cents: 4640,
        kept_usd_cents: 0,
      },
      refund: {
        credits: [{ credit_id: "cr-1", left_usd_cents: 4640 }],
        left_usd_cents: 4640,
        waiting_usd_cents: 0,
        refunded_usd_cents: 0,
      },
    };
    const waiting: Booking = {
      ...cancelled,
      refund: {
        credits: [{ credit_id: "cr-1", left_usd_cents: 4640 }],
        left_usd_cents: 4640,
        waiting_usd_cents: 4640,
        refunded_usd_cents: 0,
      },
    };
    const get = vi
      .fn()
      .mockResolvedValueOnce(cancelled)
      .mockResolvedValue(waiting);
    const refund = vi.fn(() => Promise.resolve());
    show({
      api: fakeApi({
        get,
        refund,
        refundMethods: vi.fn(() =>
          Promise.resolve([
            { id: "m-cash", name: "Cash" },
            { id: "m-aba", name: "ABA bank" },
          ]),
        ),
      }),
      capabilities: new Set([...DESK, "refunds.create", "financial.approve"]),
    });
    go("#/shortstays/st:b-1");
    const card = within(
      await screen.findByRole("region", { name: "Give the money back" }),
    );
    const button = card.getByRole("button", { name: "Refund $46.40" });
    await waitFor(() => {
      expect(card.getByLabelText(/How it goes back/)).toHaveValue("m-cash");
    });
    fireEvent.change(card.getByLabelText(/How it goes back/), {
      target: { value: "m-aba" },
    });
    fireEvent.click(button);
    expect(card.getByText("Enter the reference.")).toBeInTheDocument();
    expect(refund).not.toHaveBeenCalled();
    fireEvent.change(card.getByLabelText(/Reference/), {
      target: { value: "ABA 778899" },
    });
    fireEvent.click(button);
    await waitFor(() => {
      expect(refund).toHaveBeenCalledWith(
        "p-1",
        {
          credit_id: "cr-1",
          amount_usd_cents: 4640,
          reason: "Free cancel ST260001: the money paid goes back",
          refund_method_id: "m-aba",
          reference_note: "ABA 778899",
        },
        expect.any(String),
      );
    });
    expect(
      await screen.findByText(/Refund of \$46\.40 waits for approval\./),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open Approvals" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Refund \$/ })).toBeNull();
  });

  it("TEST-FE-1853 tells a desk without the Refund right to ask a Manager", async () => {
    const cancelled: Booking = {
      ...BOOKING,
      status: "CANCELLED",
      refund: {
        credits: [{ credit_id: "cr-1", left_usd_cents: 4640 }],
        left_usd_cents: 4640,
        waiting_usd_cents: 0,
        refunded_usd_cents: 0,
      },
    };
    show({
      api: fakeApi({ get: vi.fn(() => Promise.resolve(cancelled)) }),
      capabilities: DESK,
    });
    go("#/shortstays/st:b-1");
    expect(
      await screen.findByText(
        "Your account may not make a Refund. Ask a Manager.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Refund \$/ })).toBeNull();
  });

  it("TEST-FE-1851 shows matching Customers while the guest's name is typed", async () => {
    go("#/shortstays/new:u-503:2026-11-06");
    const { customerApi } = show({
      capabilities: new Set([...DESK, "customers.manage"]),
    });
    expect(screen.queryByLabelText("Find a guest by name or phone")).toBeNull();
    fireEvent.change(await screen.findByLabelText(/^Full name/), {
      target: { value: "Lim" },
    });
    expect(
      await screen.findByText(
        "Already a Customer? Choose them instead of adding again:",
      ),
    ).toBeInTheDocument();
    expect(customerApi.list).toHaveBeenLastCalledWith("p-1", {
      query: "Lim",
      active: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Choose" }));
    expect(
      await screen.findByRole("button", { name: "Change guest" }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/^ID or passport number/)).toBeNull();
  });

  it('TEST-FE-1946 (owner 12/11/2026: "check all card is link to correct place") the Bookings list has a status row with a count each; "?show=booked" and "?show=checked_in" open the list on that status, and a status chosen by hand is kept in the address', async () => {
    const stay = (id: string, number: string, status: Booking["status"]) => ({
      ...BOOKING,
      booking_id: id,
      booking_number: number,
      status,
    });
    const api = fakeApi({
      list: vi.fn(() =>
        Promise.resolve([
          stay("b-1", "ST260001", "BOOKED"),
          stay("b-2", "ST260002", "BOOKED"),
          stay("b-3", "ST260003", "CHECKED_IN"),
          stay("b-4", "ST260004", "CANCELLED"),
        ]),
      ),
    });
    const numbers = () =>
      screen
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("link")[0]?.textContent);

    // Home's old "Checked in" card; an address saved from it still works (T09b).
    window.location.hash = "#/shortstays?show=checked_in";
    show({ api });
    const row = await screen.findByRole("group", { name: "Status" });
    expect(
      screen
        .getByRole("link", { name: "Bookings" })
        .getAttribute("aria-current"),
    ).toBe("page");
    // Booked and Checked in always show; another status shows only when a booking has it.
    expect(
      within(row)
        .getAllByRole("button")
        .map((button) => [
          button.textContent,
          button.getAttribute("aria-pressed"),
        ]),
    ).toEqual([
      ["All 4", "false"],
      ["Booked 2", "false"],
      ["Checked in 1", "true"],
      ["Cancelled 1", "false"],
    ]);
    expect(numbers()).toEqual(["ST260003"]);
    expect(screen.getByText("1 booking")).toBeInTheDocument();

    // Home's old "Bookings" card, opened while the page is on screen.
    go("#/shortstays?show=booked");
    await waitFor(() => {
      expect(numbers()).toEqual(["ST260001", "ST260002"]);
    });
    expect(screen.getByText("2 bookings")).toBeInTheDocument();

    // By hand: the address follows, and All gives the plain address again.
    fireEvent.click(within(row).getByRole("button", { name: "Cancelled 1" }));
    expect(numbers()).toEqual(["ST260004"]);
    // Leasing batch: the address keeps the Bookings tab, so the menu's sub-item stays marked.
    expect(window.location.hash).toBe("#/shortstays?show=cancelled&tab=list");
    fireEvent.click(within(row).getByRole("button", { name: "All 4" }));
    expect(numbers()).toHaveLength(4);
    expect(window.location.hash).toBe("#/shortstays?tab=list");
    cleanup();

    // A status no booking has says so, and the row still offers the others.
    window.location.hash = "#/shortstays?show=checked_in";
    show({
      api: fakeApi({
        list: vi.fn(() => Promise.resolve([stay("b-1", "ST260001", "BOOKED")])),
      }),
    });
    expect(
      await screen.findByText("No bookings with this status."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Booked 1" }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2824 (DL-388, owner 16/12/2026) the addresses of Home's Check in today and Check out today open the Bookings list on exactly the guests those cards count, with one more pressed button after All; All, a status, the Bookings tab and the side menu leave it; an empty list says so; a search typed before is cleared, and one typed here stays after Back from a booking", async () => {
    const stay = (
      number: string,
      status: Booking["status"],
      check_in_on: string,
      check_out_on: string,
    ): Booking => ({
      ...BOOKING,
      booking_id: `b-${number}`,
      booking_number: number,
      status,
      check_in_on,
      check_out_on,
    });
    // Today is 04/11/2026 (NOW).
    const later = stay("ST260002", "BOOKED", "2026-11-09", "2026-11-12");
    const bookings = [
      stay("ST260001", "BOOKED", "2026-11-04", "2026-11-07"),
      later,
      // Late: should have come yesterday, so only in the count of Booked.
      stay("ST260003", "BOOKED", "2026-11-03", "2026-11-06"),
      stay("ST260004", "CHECKED_IN", "2026-11-01", "2026-11-04"),
      stay("ST260005", "CHECKED_IN", "2026-11-02", "2026-11-04"),
      stay("ST260006", "CHECKED_IN", "2026-11-04", "2026-11-06"),
      // Late: should have left yesterday.
      stay("ST260007", "CHECKED_IN", "2026-10-30", "2026-11-03"),
      stay("ST260008", "CHECKED_OUT", "2026-11-01", "2026-11-04"),
      stay("ST260009", "CANCELLED", "2026-11-04", "2026-11-06"),
      stay("ST260010", "NO_SHOW", "2026-11-04", "2026-11-05"),
    ];
    const all = bookings.map((booking) => booking.booking_number);
    const ofStatus = (status: Booking["status"]) =>
      bookings
        .filter((booking) => booking.status === status)
        .map((booking) => booking.booking_number);
    const home = staysNowOf(bookings, "2026-11-04");
    const parts = [
      {
        address: "#/shortstays?show=arriving&tab=list",
        guests: ["ST260001"],
        onHome: home.arriveToday,
        does: "arrives today",
        foot: "1 booking",
        en: { button: "Arriving today", empty: "No one arrives today." },
        km: { button: "មកដល់ថ្ងៃនេះ", empty: "គ្មាននរណាមកដល់ថ្ងៃនេះទេ។" },
      },
      {
        address: "#/shortstays?show=leaving&tab=list",
        guests: ["ST260004", "ST260005"],
        onHome: home.outToday,
        does: "leave today",
        foot: "2 bookings",
        en: { button: "Leaving today", empty: "No one leaves today." },
        km: { button: "ចេញថ្ងៃនេះ", empty: "គ្មាននរណាចេញថ្ងៃនេះទេ។" },
      },
    ];
    const words = {
      en: { all: "All", tab: "Bookings" },
      km: { all: "ទាំងអស់", tab: "ការកក់" },
    };

    /** Lets the browser's own address event, which comes a moment later, reach the page. */
    const settle = () =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    /** Opens an address as a link does: one address event, sent by the browser. */
    const open = async (address: string) => {
      window.location.hash = address;
      await settle();
    };
    const listShown = () =>
      waitFor(() => {
        expect(
          document.querySelector(".ss-booklist, .ui-card > .ui-empty"),
        ).not.toBeNull();
      });
    const openList = async (
      address: string,
      found: Booking[],
      language: "en" | "km" = "en",
    ) => {
      cleanup();
      await open(address);
      render(
        <PageInApp
          api={fakeApi({ list: vi.fn(() => Promise.resolve(found)) })}
          language={language}
        />,
      );
      await listShown();
    };
    const numbers = () =>
      Array.from(document.querySelectorAll(".ss-booklist .ui-no")).map(
        (link) => link.textContent,
      );
    const buttons = () =>
      Array.from(
        document.querySelectorAll('.ui-filters [role="group"] button'),
      );
    const pressed = () =>
      buttons()
        .filter((button) => button.getAttribute("aria-pressed") === "true")
        .map((button) => button.textContent);
    const emptyText = () =>
      document.querySelector(".ui-card > .ui-empty")?.textContent ?? null;
    const search = () =>
      screen.getByRole<HTMLInputElement>("searchbox", {
        name: "Search guest, phone, booking or Unit",
      });
    const press = (name: RegExp) => {
      const button = buttons().find((each) => name.test(each.textContent));
      if (button === undefined) throw new Error(`no button ${String(name)}`);
      fireEvent.click(button);
    };
    const checkGuests = (where: string, guests: string[], does: string) => {
      expect
        .soft(
          numbers(),
          `${where}: the list shows ${numbers().join(", ") || "nobody"}; only ${guests.join(", ")} ${does}`,
        )
        .toEqual(guests);
    };

    for (const part of parts) {
      // The guests, the open tab and the pressed button, in both languages.
      for (const language of ["en", "km"] as const) {
        const where = `${part.address} (${language})`;
        await openList(part.address, bookings, language);
        checkGuests(where, part.guests, part.does);
        expect
          .soft(
            numbers().length,
            `${where}: the list holds as many guests as the Home card counts`,
          )
          .toBe(part.onHome);
        expect
          .soft(
            document.querySelector('.shell-tabs [aria-current="page"]')
              ?.textContent,
            `${where}: the open tab`,
          )
          .toBe(words[language].tab);
        const button = `${part[language].button} ${String(part.guests.length)}`;
        expect
          .soft(
            {
              first: buttons()
                .slice(0, 2)
                .map((each) => each.textContent),
              pressed: pressed(),
            },
            `${where}: "${button}" is the button after All and the only one pressed`,
          )
          .toEqual({
            first: [`${words[language].all} ${String(all.length)}`, button],
            pressed: [button],
          });
        if (language === "en")
          expect
            .soft(
              document.querySelector(".ui-tfoot")?.textContent,
              `${where}: the line under the table`,
            )
            .toBe(part.foot);

        // Bookings, but none of them today.
        await openList(part.address, [later], language);
        expect
          .soft(emptyText(), `${where}: the text with no such guest today`)
          .toBe(part[language].empty);
      }
      await openList(part.address, []);
      expect
        .soft(emptyText(), `${part.address}: the text with no bookings at all`)
        .toBe("No bookings yet.");

      // Every way to leave: the list is whole again (or on the status) and the button goes.
      const ways = [
        {
          name: "All",
          leave: () => {
            press(/^All/);
          },
          guests: all,
          address: "#/shortstays?tab=list",
        },
        {
          name: "Booked",
          leave: () => {
            press(/^Booked/);
          },
          guests: ofStatus("BOOKED"),
          address: "#/shortstays?show=booked&tab=list",
        },
        {
          name: "Checked in",
          leave: () => {
            press(/^Checked in/);
          },
          guests: ofStatus("CHECKED_IN"),
          address: "#/shortstays?show=checked_in&tab=list",
        },
        {
          name: "the Bookings tab",
          leave: () => {
            fireEvent.click(screen.getByRole("link", { name: "Bookings" }));
          },
          guests: all,
          address: "#/shortstays?tab=list",
        },
        {
          name: "Bookings in the side menu",
          leave: () => {
            window.location.hash = "#/shortstays?tab=list";
          },
          guests: all,
          address: "#/shortstays?tab=list",
        },
      ];
      for (const way of ways) {
        await openList(part.address, bookings);
        way.leave();
        await settle();
        expect
          .soft(
            {
              guests: numbers(),
              address: window.location.hash,
              button: buttons().some((each) =>
                each.textContent.startsWith(part.en.button),
              ),
            },
            `${part.address}, then ${way.name}: the list, the address and if "${part.en.button}" still shows`,
          )
          .toEqual({ guests: way.guests, address: way.address, button: false });
      }

      // A search typed before would hide the guests of the card, so it is cleared.
      await openList("#/shortstays?tab=list", bookings);
      fireEvent.change(search(), { target: { value: later.booking_number } });
      expect(numbers()).toEqual([later.booking_number]);
      await open("#/home");
      await open(part.address);
      await listShown();
      const fromHome = `${part.address} from Home, after a search for ${later.booking_number}`;
      expect.soft(search().value, `${fromHome}: the search box`).toBe("");
      checkGuests(fromHome, part.guests, part.does);

      // A search typed here stays when the person goes Back from a booking.
      const [first = ""] = part.guests;
      fireEvent.change(search(), { target: { value: first } });
      fireEvent.click(screen.getByRole("link", { name: first }));
      await settle();
      expect(numbers(), `${first}: its page is open, not the list`).toEqual([]);
      act(() => {
        window.history.back();
      });
      await listShown();
      await settle();
      expect
        .soft(
          { search: search().value, guests: numbers(), pressed: pressed() },
          `${part.address}, Back from ${first}: the search, the list and the pressed button`,
        )
        .toEqual({
          search: first,
          guests: [first],
          pressed: [`${part.en.button} 1`],
        });

      // A search that hides these guests says what it says for a status.
      fireEvent.change(search(), { target: { value: later.booking_number } });
      expect
        .soft(
          { guests: numbers(), text: emptyText() },
          `${part.address}, a search for ${later.booking_number}: the list and its text`,
        )
        .toEqual({ guests: [], text: "No bookings with this status." });
    }
  });

  // Leasing batch (owner 13/11/2026, design "Short-stay calendar samples", FINAL).
  describe("Calendar as a booking chart", () => {
    /**
     * b-1 arrives today in U501; b-3 leaves today from U503. fakeApi takes b-3 out of the answer
     * for the days from today on, as the server does, so only the bookings read gives b-3.
     */
    function deskDay(from: string, days: number): StayCalendar {
      const found = calendar(from, days);
      const [u501, u503] = found.units;
      if (u501 === undefined || u503 === undefined) throw new Error("fixture");
      return {
        ...found,
        units: [
          {
            ...u501,
            bookings: [
              {
                booking_id: "b-1",
                booking_number: "ST260001",
                guest_name: "Lim Dara",
                status: "BOOKED",
                source: "WALK_IN",
                check_in_on: "2026-11-04",
                check_out_on: "2026-11-07",
                paid: true,
              },
            ],
          },
          {
            ...u503,
            bookings: [
              {
                booking_id: "b-3",
                booking_number: "ST260003",
                guest_name: "Sok Chea",
                status: "CHECKED_IN",
                source: "WALK_IN",
                check_in_on: "2026-11-01",
                check_out_on: "2026-11-04",
                paid: true,
              },
            ],
          },
        ],
      };
    }
    const LEAVING: Booking = {
      ...BOOKING,
      booking_id: "b-3",
      booking_number: "ST260003",
      guest_name: "Sok Chea",
      unit_id: "u-503",
      unit_number: "U503",
      status: "CHECKED_IN",
      check_in_on: "2026-11-01",
      check_out_on: "2026-11-04",
      version: 4,
    };
    const READY: Booking = {
      ...TODAY_STAY,
      payment: "PAID",
      deposit: DEPOSIT,
      guest_has_id: true,
      unit_status: "VACANT",
    };
    function deskApi(arriving: Booking): ShortStaysApi {
      return fakeApi({
        calendar: vi.fn((_: string, from: string, days: number) =>
          Promise.resolve(deskDay(from, days)),
        ),
        list: vi.fn(() => Promise.resolve([arriving, LEAVING])),
        get: vi.fn((_: string, id: string) =>
          Promise.resolve(id === "b-3" ? LEAVING : arriving),
        ),
      });
    }
    /** One quick number above the Calendar, by its name. */
    function tile(name: string): Element | undefined {
      return Array.from(document.querySelectorAll(".ss-kpi")).find(
        (each) => each.querySelector("span")?.textContent === name,
      );
    }
    function tileNumber(name: string): string {
      return tile(name)?.querySelector("b")?.textContent ?? "no number";
    }
    /** The guests under "Leaving" in the open Today panel, each with the row's button. */
    function leavingRows() {
      const heading = screen.getByRole("heading", { name: /^Leaving/ });
      return Array.from(
        heading.nextElementSibling?.querySelectorAll("li") ?? [],
      ).map((row) => ({
        guest: row.querySelector("a > span")?.textContent ?? "",
        button: row.querySelector("button"),
      }));
    }

    it("TEST-FE-2178 shows a week, 2 weeks or a month; Earlier and Later move a week, or a month on Month", async () => {
      const { api } = show();
      await screen.findByRole("table");
      const views = screen.getByRole("group", { name: "How many days" });
      expect(
        within(views).getByRole("button", { name: "2 weeks" }),
      ).toHaveAttribute("aria-pressed", "true");
      fireEvent.click(within(views).getByRole("button", { name: "Week" }));
      expect(
        await screen.findByText("04/11/2026 to 10/11/2026"),
      ).toBeInTheDocument();
      expect(api.calendar).toHaveBeenCalledWith("p-1", "2026-11-04", 7);
      fireEvent.click(
        within(screen.getByRole("group", { name: "How many days" })).getByRole(
          "button",
          { name: "Month" },
        ),
      );
      expect(
        await screen.findByText("04/11/2026 to 03/12/2026"),
      ).toBeInTheDocument();
      expect(api.calendar).toHaveBeenCalledWith("p-1", "2026-11-04", 30);
      fireEvent.click(screen.getByRole("button", { name: /Later/ }));
      expect(
        await screen.findByText("04/12/2026 to 02/01/2027"),
      ).toBeInTheDocument();
      expect(api.calendar).toHaveBeenCalledWith("p-1", "2026-12-04", 30);
    });

    it("TEST-FE-2179 counts the free rooms of each Unit type each night and shows the room's own state under its number", async () => {
      show({
        api: fakeApi({
          calendar: vi.fn((_: string, from: string, days: number) => {
            const found = calendar(from, days);
            return Promise.resolve({
              ...found,
              units: found.units.map((unit) =>
                unit.unit_id === "u-501"
                  ? { ...unit, status: "CLEANING" }
                  : unit,
              ),
            });
          }),
        }),
      });
      const table = await screen.findByRole("table");
      const studios = within(table).getByRole("row", { name: /^Studio/ });
      const nights = within(studios).getAllByRole("cell");
      // 04/11 U501 is free; 05/11 to 07/11 Lim Dara has it.
      expect(nights[0]).toHaveTextContent("1 free");
      expect(nights[1]).toHaveTextContent("Full");
      expect(nights[1]).toHaveClass("full");
      const u501 = within(table).getByRole("row", { name: /U501/ });
      expect(
        within(u501).getByRole("rowheader", { name: "U501Needs cleaning" }),
      ).toBeInTheDocument();
      const u503 = within(table).getByRole("row", { name: /U503/ });
      expect(within(u503).getByText("Ready")).toBeInTheDocument();
    });

    it("TEST-FE-2180 shows the quick numbers: full tonight, arriving, leaving, not paid; booking sites only to the Owner and the Manager", async () => {
      show();
      const full = (await screen.findByText("Tonight")).closest("div");
      // Owner 14/11/2026: "Tonight" shows the Units taken (0), with "2 free" under it.
      expect(full?.querySelector("b")).toHaveTextContent(/^0$/);
      expect(full).toHaveTextContent("2 free");
      // Owner 13/11/2026 evening: Not paid yet opens the Not paid panel from the right.
      const unpaid = screen.getByRole("button", { name: /Not paid yet/ });
      expect(unpaid).toHaveTextContent("1");
      expect(unpaid).toHaveClass("warn");
      fireEvent.click(unpaid);
      const panel = screen.getByRole("dialog", { name: "Not paid" });
      expect(
        within(panel).getByRole("link", {
          name: /Lim Dara · U501 · arrives 05\/11\/2026/,
        }),
      ).toHaveAttribute("href", "#/shortstays/st%3Ab-1");
      fireEvent.click(within(panel).getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("link", { name: /Online/ }),
      ).not.toBeInTheDocument();
      cleanup();
      window.location.hash = "#/shortstays";
      show({
        api: fakeApi({
          siteCalendars: vi.fn(() =>
            Promise.resolve([
              {
                calendar_id: "c-1",
                unit_id: "u-501",
                unit_number: "U501",
                site_name: "Agoda",
                import_url: "https://agoda.example/ical/1",
                active: true,
                last_read_at: "2026-11-04T03:00:00Z",
                last_read_ok: false,
                last_error: "The site answered 404",
                version: 2,
                holds: 0,
              },
            ]),
          ),
        }),
        capabilities: new Set([...DESK, "short_stays.approve"]),
      });
      const sites = await screen.findByRole("link", { name: /Online/ });
      expect(sites).toHaveTextContent("Agoda (U501): could not read");
      // Owner 14/11/2026: the last read time, short, at the top right.
      expect(sites.querySelector("b")).toHaveTextContent("04/11 10:00");
      expect(sites).toHaveClass("warn");
      expect(sites).toHaveAttribute("href", "#/settings/sites");
    });

    it("TEST-FE-2181 shows the step still missing before a check-in, in the desk's order", () => {
      expect(nextStep({ ...READY, payment: "NOT_BILLED" })).toBe("pay");
      expect(nextStep({ ...READY, payment: "PAID_ON_SITE" })).toBe("in");
      expect(nextStep({ ...READY, deposit: null })).toBe("deposit");
      expect(
        nextStep({ ...READY, deposit: { ...DEPOSIT, status: "RETURNED" } }),
      ).toBe("deposit");
      expect(nextStep({ ...READY, guest_has_id: false })).toBe("id");
      expect(nextStep({ ...READY, unit_status: "CLEANING" })).toBe("room");
      expect(nextStep(READY)).toBe("in");
    });

    it("TEST-FE-2182 a guest who has not paid gets Pay, which opens the booking; a room not ready opens Housekeeping", async () => {
      show({ api: deskApi({ ...READY, payment: "NOT_BILLED" }) });
      fireEvent.click(
        await screen.findByRole("button", { name: /Arriving today/ }),
      );
      const today = screen.getByRole("dialog", {
        name: "Today · 04/11/2026",
      });
      expect(
        await within(today).findByRole("link", { name: "Pay" }),
      ).toHaveAttribute("href", "#/shortstays/st%3Ab-1");
      expect(within(today).getByText("Not paid")).toHaveClass("ss-warn");
      expect(
        within(today).queryByRole("button", { name: "Check in" }),
      ).not.toBeInTheDocument();
      cleanup();
      window.location.hash = "#/shortstays";
      show({ api: deskApi({ ...READY, unit_status: "CLEANING" }) });
      fireEvent.click(
        await screen.findByRole("button", { name: /Arriving today/ }),
      );
      expect(
        await screen.findByRole("link", { name: "Room not ready" }),
      ).toHaveAttribute("href", "#/shortstays?tab=clean");
    });

    it("TEST-FE-2183 checks a ready guest in from the Today panel after both ticks, and the Calendar reads again", async () => {
      const api = deskApi(READY);
      show({ api });
      fireEvent.click(
        await screen.findByRole("button", { name: /Arriving today/ }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Check in" }));
      const dialog = await screen.findByRole("dialog", {
        name: "Check in Lim Dara",
      });
      const calls = vi.mocked(api.calendar).mock.calls.length;
      fireEvent.click(within(dialog).getByRole("button", { name: "Check in" }));
      expect(
        await within(dialog).findByText(
          "Tick both boxes: ID copy made and house rules signed.",
        ),
      ).toBeInTheDocument();
      expect(api.step).not.toHaveBeenCalled();
      for (const box of within(dialog).getAllByRole("checkbox"))
        fireEvent.click(box);
      fireEvent.click(within(dialog).getByRole("button", { name: "Check in" }));
      await waitFor(() => {
        expect(api.step).toHaveBeenCalledWith("p-1", "b-1", "check-in", {
          version: 1,
          id_copy_made: true,
          house_rules_signed: true,
        });
      });
      expect(
        await screen.findByText("Lim Dara is checked in."),
      ).toBeInTheDocument();
      await waitFor(() => {
        expect(vi.mocked(api.calendar).mock.calls.length).toBeGreaterThan(
          calls,
        );
      });
    });

    it("TEST-FE-2184 checks a leaving guest out from the Today panel", async () => {
      const api = deskApi(READY);
      show({ api });
      fireEvent.click(
        await screen.findByRole("button", { name: /Leaving today/ }),
      );
      const today = screen.getByRole("dialog", { name: /Today/ });
      expect(await within(today).findByText("Sok Chea")).toBeInTheDocument();
      fireEvent.click(within(today).getByRole("button", { name: "Check out" }));
      const dialog = await screen.findByRole("dialog", {
        name: "Check out Sok Chea",
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Check out" }),
      );
      await waitFor(() => {
        expect(api.step).toHaveBeenCalledWith("p-1", "b-3", "check-out", {
          version: 4,
        });
      });
      expect(
        await screen.findByText("Sok Chea is checked out."),
      ).toBeInTheDocument();
    });

    it("TEST-FE-2185 shows no Check in or Check out button to a person without the desk right", async () => {
      show({
        api: deskApi(READY),
        capabilities: new Set(["short_stays.read"]),
      });
      fireEvent.click(
        await screen.findByRole("button", { name: /Leaving today/ }),
      );
      const today = screen.getByRole("dialog", { name: /Today/ });
      expect(await within(today).findByText("Sok Chea")).toBeInTheDocument();
      expect(
        within(today).queryByRole("button", { name: /Check/ }),
      ).not.toBeInTheDocument();
      // A free night does not open New booking either.
      const table = await screen.findByRole("table");
      expect(
        within(table).queryByRole("link", { name: /New booking/ }),
      ).not.toBeInTheDocument();
    });

    it("TEST-FE-2826 (DL-388, T09c) Leaving today in the Today panel shows the guests Home's Check out today counts, each with Check out, and N staying counts every checked-in guest, with a calendar answer that leaves those guests out as the server's does; the other numbers keep their rule, also after a check-out", async () => {
      const today = "2026-11-04";
      const guest = (
        unit: string,
        guest_name: string,
        status: Booking["status"],
        check_in_on: string,
        check_out_on: string,
        extra: Partial<Booking> = {},
      ): Booking => ({
        ...READY,
        booking_id: `b-${unit}`,
        booking_number: `ST260${unit.slice(1)}`,
        unit_id: `u-${unit}`,
        unit_number: unit,
        guest_name,
        status,
        check_in_on,
        check_out_on,
        ...extra,
      });
      const unpaid = { payment: "UNPAID" } as const;
      // One set of bookings gives both answers: the bookings read and the calendar.
      let bookings = [
        guest("U501", "Lim Dara", "BOOKED", "2026-11-04", "2026-11-07"),
        guest("U503", "Sok Chea", "CHECKED_IN", "2026-11-01", "2026-11-04", {
          version: 4,
        }),
        guest("U504", "Kim Lina", "CHECKED_IN", "2026-11-02", "2026-11-04"),
        guest("U505", "Chan Mony", "CHECKED_IN", "2026-11-03", "2026-11-06"),
        // Late: should have left yesterday.
        guest("U506", "Pich Sophea", "CHECKED_IN", "2026-10-30", "2026-11-03"),
        // Due yesterday for one night, and did not come.
        guest(
          "U507",
          "Keo Vanna",
          "BOOKED",
          "2026-11-03",
          "2026-11-04",
          unpaid,
        ),
        guest(
          "U508",
          "Ros Thida",
          "BOOKED",
          "2026-11-05",
          "2026-11-08",
          unpaid,
        ),
        // Left this morning; a Lease of the Unit starts today.
        guest("U509", "Meas Rina", "CHECKED_OUT", "2026-11-01", "2026-11-04"),
      ];
      const toClean = new Set(["U510"]);
      const units = [...bookings.map((each) => each.unit_number), "U510"];
      const answer = (from: string, days: number): StayCalendar => ({
        from,
        days,
        today,
        units: units.map((unit) => ({
          unit_id: `u-${unit}`,
          unit_number: unit,
          unit_type: "STUDIO",
          status: toClean.has(unit) ? "CLEANING" : "VACANT",
          for_rent: true,
          monthly_rent_usd_cents: 29900,
          bookings: bookings
            .filter((each) => each.unit_number === unit)
            .map((each) => ({
              booking_id: each.booking_id,
              booking_number: each.booking_number,
              guest_name: each.guest_name,
              status: each.status,
              source: each.source,
              check_in_on: each.check_in_on,
              check_out_on: each.check_out_on,
              paid: each.payment === "PAID",
            })),
          leases:
            unit === "U509"
              ? [
                  {
                    lease_id: "l-509",
                    start_date: today,
                    end_date: "2027-11-03",
                  },
                ]
              : [],
          reserved: false,
          site_holds: [],
        })),
      });
      const one = (id: string): Booking => {
        const found = bookings.find((each) => each.booking_id === id);
        if (found === undefined) throw new Error(`no booking ${id}`);
        return found;
      };
      const api = fakeApi({
        calendar: (_, from, days) => Promise.resolve(answer(from, days)),
        // The server sends the latest check-in day first.
        list: vi.fn(() =>
          Promise.resolve(
            [...bookings].sort((a, b) =>
              b.check_in_on.localeCompare(a.check_in_on),
            ),
          ),
        ),
        get: vi.fn((_: string, id: string) => Promise.resolve(one(id))),
        step: vi.fn((_: string, id: string) => {
          bookings = bookings.map((each) =>
            each.booking_id === id
              ? { ...each, status: "CHECKED_OUT", version: each.version + 1 }
              : each,
          );
          toClean.add(one(id).unit_number);
          return Promise.resolve(one(id));
        }),
      });
      const home = staysNowOf(bookings, today);
      expect(home).toEqual({
        booked: 3,
        arriveToday: 1,
        checkedIn: 4,
        outToday: 2,
      });

      const checkOthers = (when: string) => {
        for (const [name, number, why] of [
          ["Arriving today", "1", "only Lim Dara U501 arrives today"],
          [
            "Not paid yet",
            "1",
            "only Ros Thida U508; Keo Vanna U507 was due yesterday",
          ],
          ["Tonight", "2", "U501 and U505 are taken tonight"],
        ] as const)
          expect
            .soft(
              tileNumber(name),
              `${name}, ${when}: the panel shows ${tileNumber(name)}; ${why}`,
            )
            .toBe(number);
        expect
          .soft(
            tile("Tonight")?.lastElementChild?.textContent,
            `Tonight, ${when}: the free Units; U509 has a Lease from today`,
          )
          .toBe("6 free");
      };
      const checkDrawer = (
        when: string,
        guests: string[],
        staying: number,
        cleaning: string,
      ) => {
        const rows = leavingRows();
        expect
          .soft(
            rows.map((row) => `${row.guest}: ${row.button?.textContent ?? ""}`),
            `Leaving in the Today panel, ${when}: the guests in Unit order, each with Check out`,
          )
          .toEqual(guests.map((each) => `${each}: Check out`));
        const drawer = screen.getByRole("dialog", {
          name: "Today · 04/11/2026",
        });
        const shown = within(drawer).getByText(/ staying$/).textContent;
        expect
          .soft(
            shown,
            `Today panel, ${when}: it says "${shown}"; ${String(staying)} guests are checked in, as Home's "staying now" counts`,
          )
          .toBe(`${String(staying)} staying`);
        expect
          .soft(
            drawer.querySelector(".ss-today-clean p")?.textContent,
            `Today panel, ${when}: the rooms to clean`,
          )
          .toBe(cleaning);
      };

      show({ api });
      await screen.findByText("Leaving today");
      expect
        .soft(
          tileNumber("Leaving today"),
          `Leaving today, 04/11/2026: the panel shows ${tileNumber("Leaving today")}; 2 guests leave today (Sok Chea U503, Kim Lina U504), as Home's Check out today counts`,
        )
        .toBe(String(home.outToday));
      checkOthers("before the check-out");
      fireEvent.click(screen.getByRole("button", { name: /^Leaving today/ }));
      checkDrawer(
        "before the check-out",
        ["Sok Chea · U503", "Kim Lina · U504"],
        home.checkedIn,
        "U510",
      );

      const out = leavingRows().find((row) => row.guest.endsWith("U503"));
      if (out?.button == null)
        throw new Error(
          "Today panel, 04/11/2026: no Check out button for Sok Chea U503, who leaves today",
        );
      fireEvent.click(out.button);
      const dialog = await screen.findByRole("dialog", {
        name: "Check out Sok Chea",
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Check out" }),
      );
      expect(
        await screen.findByText("Sok Chea is checked out."),
      ).toBeInTheDocument();
      expect(api.step).toHaveBeenCalledWith("p-1", "b-U503", "check-out", {
        version: 4,
      });
      await waitFor(() => {
        expect(
          tileNumber("Leaving today"),
          "Leaving today after Sok Chea U503 is checked out: only Kim Lina U504 still leaves today",
        ).toBe("1");
      });
      const after = staysNowOf(bookings, today);
      expect(after.outToday).toBe(1);
      checkOthers("after the check-out");
      checkDrawer(
        "after the check-out",
        ["Kim Lina · U504"],
        after.checkedIn,
        "U503 · U510",
      );
      expect(after.checkedIn).toBe(3);
    });

    it("TEST-FE-2828 (DL-388, T09c) the Today panel shows no number while the bookings read runs; when it fails the panel says so, and Try again reads again and shows the guest who leaves today", async () => {
      const reads: {
        resolve: (found: Booking[]) => void;
        reject: (error: Error) => void;
      }[] = [];
      const api: ShortStaysApi = {
        ...deskApi(READY),
        list: vi.fn(
          () =>
            new Promise<Booking[]>((resolve, reject) => {
              reads.push({ resolve, reject });
            }),
        ),
      };
      /** Lets every answer that is there reach the page. */
      const settle = (answer: () => void = () => undefined) =>
        act(async () => {
          answer();
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
      const checkNoNumber = (when: string) => {
        expect
          .soft(
            tile("Leaving today"),
            `${when}: the panel shows "Leaving today ${tileNumber("Leaving today")}", a number no read gave`,
          )
          .toBeUndefined();
      };

      show({ api });
      await screen.findByRole("table");
      await waitFor(() => {
        // The Calendar's own read, then the panel's.
        expect(
          vi.mocked(api.calendar).mock.calls.length,
        ).toBeGreaterThanOrEqual(2);
      });
      await settle();
      checkNoNumber("the bookings read is not back");
      expect
        .soft(
          screen.queryByText("Loading…"),
          'the bookings read is not back: the panel says "Loading…"',
        )
        .not.toBeNull();

      await settle(() => {
        reads.at(-1)?.reject(new Error("no answer"));
      });
      checkNoNumber("the bookings read failed");
      const retry = screen.queryByRole("button", { name: "Try again" });
      expect
        .soft(
          screen.queryByText("This could not be loaded."),
          "the bookings read failed: the panel says it could not be loaded",
        )
        .not.toBeNull();
      if (retry === null)
        throw new Error(
          "the bookings read failed: the panel has no Try again button",
        );

      const before = reads.length;
      fireEvent.click(retry);
      await settle();
      expect(reads, "Try again reads the bookings again").toHaveLength(
        before + 1,
      );
      checkNoNumber("the second bookings read is not back");
      await settle(() => {
        reads.at(-1)?.resolve([READY, LEAVING]);
      });
      expect(tileNumber("Leaving today")).toBe("1");
      fireEvent.click(screen.getByRole("button", { name: /^Leaving today/ }));
      expect(leavingRows().map((row) => row.guest)).toEqual([
        "Sok Chea · U503",
      ]);
    });

    // T09d (UX-45): the Today panel after a read that failed.
    type Words = "en" | "km";
    const PANEL_WORDS = {
      en: {
        loading: "Loading…",
        failed: "This could not be loaded.",
        retry: "Try again",
        close: "Close",
        title: "Today · 04/11/2026",
        staying: (guests: number) => `${String(guests)} staying`,
      },
      km: {
        loading: "កំពុងផ្ទុក…",
        failed: "មិនអាចអានបានទេឥឡូវនេះ។",
        retry: "សាកម្តងទៀត",
        close: "បិទ",
        title: "ថ្ងៃនេះ · 04/11/2026",
        staying: (guests: number) => `កំពុងស្នាក់ ${String(guests)}`,
      },
    };
    const CHECK_OUT = {
      name: "check-out",
      guest: "Sok Chea",
      /** The guests still checked in after the step. */
      staying: 0,
      en: {
        tile: "Leaving today",
        button: "Check out",
        ask: "Check out Sok Chea",
        done: "Sok Chea is checked out.",
      },
      km: {
        tile: "ចេញថ្ងៃនេះ",
        button: "ចេញ",
        ask: "ចុះឈ្មោះចេញ Sok Chea",
        done: "Sok Chea បានចុះឈ្មោះចេញ។",
      },
    };
    const CHECK_IN: typeof CHECK_OUT = {
      name: "check-in",
      guest: "Lim Dara",
      staying: 2,
      en: {
        tile: "Arriving today",
        button: "Check in",
        ask: "Check in Lim Dara",
        done: "Lim Dara is checked in.",
      },
      km: {
        tile: "មកដល់ថ្ងៃនេះ",
        button: "ចូល",
        ask: "ចុះឈ្មោះចូល Lim Dara",
        done: "Lim Dara បានចុះឈ្មោះចូល។",
      },
    };
    const STEP_CASES = [CHECK_OUT, CHECK_IN].flatMap((step) =>
      (["en", "km"] as const).map((language) => ({ step, language })),
    );

    /** A Calendar or bookings read, which waits until the test ends it. */
    interface HeldRead {
      name: string;
      running: boolean;
      end: (works: boolean) => void;
    }
    /** Does one thing, then lets every answer that is there reach the page. */
    const pause = (change: () => void = () => undefined) =>
      act(async () => {
        change();
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    /** Lim Dara arrives today and Sok Chea leaves today; a saved step changes the next reads. */
    function heldDesk() {
      let bookings: Booking[] = [READY, LEAVING];
      const reads: HeldRead[] = [];
      const one = (id: string): Booking => {
        const found = bookings.find((each) => each.booking_id === id);
        if (found === undefined) throw new Error(`no booking ${id}`);
        return found;
      };
      // The answer is what the server had when the read started.
      const hold = <T,>(name: string, found: T) =>
        new Promise<T>((resolve, reject) => {
          const read: HeldRead = {
            name,
            running: true,
            end: (works) => {
              read.running = false;
              if (works) resolve(found);
              else reject(new Error("no answer"));
            },
          };
          reads.push(read);
        });
      const api = fakeApi({
        calendar: (_, from, days) => {
          const found = deskDay(from, days);
          return hold(`calendar ${String(days)}`, {
            ...found,
            units: found.units.map((unit) => ({
              ...unit,
              bookings: unit.bookings.map((each) => ({
                ...each,
                status: one(each.booking_id).status,
              })),
            })),
          });
        },
        list: vi.fn(() => hold("bookings", bookings)),
        get: vi.fn((_: string, id: string) => Promise.resolve(one(id))),
        step: vi.fn((_: string, id: string, which: string) => {
          bookings = bookings.map((each) =>
            each.booking_id === id
              ? {
                  ...each,
                  status: which === "check-in" ? "CHECKED_IN" : "CHECKED_OUT",
                  version: each.version + 1,
                }
              : each,
          );
          return Promise.resolve(one(id));
        }),
      });
      const running = () => reads.filter((read) => read.running);
      return {
        api,
        running,
        /** How many reads there were so far. */
        count: () => reads.length,
        /** The server has this booking changed; the reads that start from now on show it. */
        change: (id: string, changed: Partial<Booking>) => {
          bookings = bookings.map((each) =>
            each.booking_id === id ? { ...each, ...changed } : each,
          );
        },
        /** The names of the reads that started after the first `count`. */
        since: (count: number) => reads.slice(count).map((read) => read.name),
        /** Ends the reads that run now, and not the ones that start after them. */
        end: (works: boolean, which = running()) =>
          pause(() => {
            for (const read of which) read.end(works);
          }),
        /** Ends every read, also the ones that start meanwhile. */
        finish: async (works: (read: HeldRead) => boolean = () => true) => {
          for (let round = 0; round < 10 && running().length > 0; round++)
            await pause(() => {
              for (const read of running()) read.end(works(read));
            });
        },
      };
    }
    function press(element: Element | null | undefined, what: string) {
      if (element == null) throw new Error(`${what} is not on the page`);
      fireEvent.click(element);
    }
    const inCalendarPart = (element: Element) =>
      element.closest(".ss-calmain") !== null;
    /** How many times the Calendar part and the panel say "This could not be loaded." */
    function notices(language: Words) {
      const all = screen.queryAllByText(PANEL_WORDS[language].failed);
      const calendar = all.filter(inCalendarPart).length;
      return { calendar, panel: all.length - calendar };
    }
    function retryOf(part: "calendar" | "panel", language: Words) {
      return screen
        .queryAllByRole("button", { name: PANEL_WORDS[language].retry })
        .find((each) => inCalendarPart(each) === (part === "calendar"));
    }
    /** What the panel shows: the saved message, its numbers, its rows and its notices. */
    function panelNow(language: Words, done: string) {
      return {
        done: screen.queryAllByText(done).length,
        numbers: document.querySelectorAll(".ss-kpi").length,
        rows: Array.from(document.querySelectorAll(".ss-guests li")).map(
          (row) => row.textContent,
        ),
        loading: screen.queryAllByText(PANEL_WORDS[language].loading).length,
        failed: notices(language).panel,
      };
    }
    /** The step buttons a guest has in the Today panel. */
    function buttonsOf(guest: string): string[] {
      return Array.from(document.querySelectorAll(".ss-guests li"))
        .filter((row) => row.textContent.includes(guest))
        .flatMap((row) =>
          Array.from(row.querySelectorAll("button")).map(
            (button) => button.textContent,
          ),
        );
    }
    const drawerOf = (language: Words) =>
      screen.queryByRole("dialog", { name: PANEL_WORDS[language].title });
    /** The page on the Week view: its own read asks 7 days, the panel's 14. */
    async function openDesk(language: Words) {
      cleanup();
      window.location.hash = "#/shortstays";
      const desk = heldDesk();
      show({ api: desk.api, language });
      await desk.finish();
      press(document.querySelector(".ss-views button"), "The Week button");
      await desk.finish();
      return desk;
    }
    /** Opens the Today panel and the Check in or Check out dialog of the step's guest. */
    async function askStep(step: typeof CHECK_OUT, language: Words) {
      press(tile(step[language].tile), step[language].tile);
      const row = Array.from(document.querySelectorAll(".ss-guests li")).find(
        (each) => each.textContent.includes(step.guest),
      );
      press(row?.querySelector("button"), step[language].button);
      await pause();
      return screen.getByRole("dialog", { name: step[language].ask });
    }
    async function saveStep(
      api: ShortStaysApi,
      step: typeof CHECK_OUT,
      dialog: HTMLElement,
    ) {
      for (const box of within(dialog).queryAllByRole("checkbox"))
        fireEvent.click(box);
      press(
        dialog.querySelector('button[type="submit"]'),
        "The dialog's button",
      );
      await pause();
      expect(api.step, `${step.name} of ${step.guest}`).toHaveBeenCalledTimes(
        1,
      );
    }

    it("TEST-FE-2830 (UX-45, T09d) when the first Calendar read fails the Today panel still reads and shows its numbers; when both fail each part says so, and each Try again reads its own part", async () => {
      const words = PANEL_WORDS.en;
      const checkNumbers = (when: string) => {
        for (const [name, number] of [
          ["Tonight", "1"],
          ["Arriving today", "1"],
          ["Leaving today", "1"],
          ["Not paid yet", "0"],
        ] as const)
          expect
            .soft(
              tileNumber(name),
              `${when}: ${name} shows ${tileNumber(name)}, expected ${number}`,
            )
            .toBe(number);
      };

      const first = heldDesk();
      show({ api: first.api });
      await pause();
      expect(first.since(0), "the Calendar reads first").toEqual([
        "calendar 14",
      ]);
      await first.end(false);
      const when = "the first Calendar read failed";
      const says = screen.queryByText(words.loading) !== null;
      const running = first.running().length;
      const panelReads = first
        .since(0)
        .filter((name) => name === "bookings").length;
      expect
        .soft(
          { loadingForNothing: says && running === 0, panelReads },
          `${when}: the quick numbers ${says ? "say" : "do not say"} "Loading…" with ${String(running)} reads running; the panel made ${String(panelReads)} bookings reads, expected 1`,
        )
        .toEqual({ loadingForNothing: false, panelReads: 1 });
      await first.finish();
      checkNumbers(`${when}, the panel's read worked`);
      expect
        .soft(
          notices("en"),
          `${when}, the panel's read worked: only the Calendar part says "${words.failed}"`,
        )
        .toEqual({ calendar: 1, panel: 0 });
      let before = first.count();
      press(retryOf("calendar", "en"), "The Calendar's Try again");
      await first.finish();
      expect
        .soft(
          first.since(before),
          `${when}: the Calendar's Try again reads the Calendar, then the panel`,
        )
        .toEqual(["calendar 14", "calendar 14", "bookings"]);
      checkNumbers(`${when}, then its Try again worked`);
      expect
        .soft(notices("en"), "the Calendar's Try again worked: no notice")
        .toEqual({ calendar: 0, panel: 0 });

      cleanup();
      const second = heldDesk();
      show({ api: second.api });
      await second.finish(() => false);
      expect
        .soft(
          {
            ...notices("en"),
            loading: screen.queryAllByText(words.loading).length,
            numbers: document.querySelectorAll(".ss-kpi").length,
          },
          `the Calendar read and the panel's read failed: each part says "${words.failed}" and no number shows`,
        )
        .toEqual({ calendar: 1, panel: 1, loading: 0, numbers: 0 });
      before = second.count();
      press(
        retryOf("panel", "en"),
        "Both reads failed: the panel's own Try again",
      );
      await pause();
      expect
        .soft(
          second.since(before),
          "both reads failed: the panel's Try again reads the panel only",
        )
        .toEqual(["calendar 14", "bookings"]);
      await second.finish();
      checkNumbers("both reads failed, then the panel's Try again worked");
      expect
        .soft(
          notices("en"),
          "both reads failed, then the panel's Try again worked: the Calendar part keeps its notice",
        )
        .toEqual({ calendar: 1, panel: 0 });
    });

    it("TEST-FE-2832 (UX-45, T09d) after a saved check-in or check-out the old button goes at once and the saved message stays, also when the Calendar read after it fails: the panel reads again and shows the new numbers", async () => {
      for (const { step, language } of STEP_CASES) {
        const words = PANEL_WORDS[language];
        const { tile: name, button, done } = step[language];
        const desk = await openDesk(language);
        const dialog = await askStep(step, language);
        const before = desk.count();
        await saveStep(desk.api, step, dialog);
        const saved = `(${language}) ${step.name} of ${step.guest} saved`;

        const checkReading = (when: string) => {
          expect
            .soft(
              {
                ...panelNow(language, done),
                drawer: drawerOf(language) !== null,
              },
              `${saved}, ${when}: the open Today panel shows "${done}" and "${words.loading}", and no old number, guest or button`,
            )
            .toEqual({
              done: 1,
              numbers: 0,
              rows: [],
              loading: 1,
              failed: 0,
              drawer: true,
            });
        };
        expect
          .soft(desk.since(before), `${saved}: the Calendar reads first`)
          .toEqual(["calendar 7"]);
        checkReading("the Calendar read runs");
        await desk.end(false);
        checkReading("the Calendar read failed and the panel's read runs");
        await desk.finish();

        const failed = `${saved}, the Calendar read after it failed`;
        const left = buttonsOf(step.guest);
        const panelReads = desk
          .since(before)
          .filter((read) => read === "bookings").length;
        expect
          .soft(
            { left, panelReads },
            `${failed}: "${button}" ${left.length > 0 ? "still shows" : "does not show"} for ${step.guest} under "${done}"; the panel made ${String(panelReads)} reads after the save, expected 1`,
          )
          .toEqual({ left: [], panelReads: 1 });
        const drawer = drawerOf(language);
        expect
          .soft(
            {
              done: drawer?.textContent.includes(done),
              staying: drawer?.textContent.includes(
                words.staying(step.staying),
              ),
              number: tileNumber(name),
            },
            `${failed}: the open Today panel keeps "${done}" and says "${words.staying(step.staying)}"; ${name} shows ${tileNumber(name)}, expected 0`,
          )
          .toEqual({ done: true, staying: true, number: "0" });
        expect
          .soft(
            notices(language),
            `${failed}: only the Calendar part says "${words.failed}"`,
          )
          .toEqual({ calendar: 1, panel: 0 });

        // The Calendar's Try again, behind the panel, repairs both.
        press(
          screen.queryByRole("button", { name: words.close }),
          `${failed}: ${words.close}`,
        );
        const beforeRetry = desk.count();
        press(
          retryOf("calendar", language),
          `${failed}: the Calendar's ${words.retry}`,
        );
        await desk.finish();
        expect
          .soft(
            desk.since(beforeRetry),
            `${failed}: the Calendar's Try again reads the Calendar, then the panel`,
          )
          .toEqual(["calendar 7", "calendar 14", "bookings"]);
        expect
          .soft(
            {
              ...notices(language),
              done: screen.queryAllByText(done).length,
              number: tileNumber(name),
            },
            `${failed}, then its Try again worked: no notice, "${done}" is on the page and ${name} shows 0`,
          )
          .toEqual({ calendar: 0, panel: 0, done: 1, number: "0" });
      }
    });

    it("TEST-FE-2834 (UX-45, T09d) when the panel's own read fails after a saved check-in or check-out, the Today panel stays open with the saved message and Try again; an answer from before the save is dropped, and a failed read closes no open Check out dialog", async () => {
      for (const { step, language } of STEP_CASES) {
        const words = PANEL_WORDS[language];
        const { tile: name, done } = step[language];
        const desk = await openDesk(language);
        const dialog = await askStep(step, language);
        await saveStep(desk.api, step, dialog);
        await desk.finish((read) => read.name !== "bookings");

        const failed = `(${language}) ${step.name} of ${step.guest} saved, the panel's read after it failed`;
        const onlyMessages = {
          done: 1,
          numbers: 0,
          rows: [],
          loading: 0,
          failed: 1,
        };
        const shown = screen.queryAllByText(done).length;
        const drawer = drawerOf(language);
        expect
          .soft(
            { done: shown, drawer: drawer !== null },
            `${failed}: "${done}" is ${shown > 0 ? "" : "not "}on the page and the Today panel is ${drawer === null ? "closed" : "open"}`,
          )
          .toEqual({ done: 1, drawer: true });
        expect
          .soft(
            {
              ...panelNow(language, done),
              retry: retryOf("panel", language) !== undefined,
              calendar: notices(language).calendar,
            },
            `${failed}: the panel shows "${done}", "${words.failed}" and "${words.retry}", and no number, guest or button`,
          )
          .toEqual({ ...onlyMessages, retry: true, calendar: 0 });

        if (drawer !== null)
          press(
            within(drawer).queryByRole("button", { name: words.close }),
            `${failed}: ${words.close}`,
          );
        expect
          .soft(
            {
              ...panelNow(language, done),
              drawer: drawerOf(language) !== null,
            },
            `${failed}, then ${words.close}: "${done}" and the notice are on the page`,
          )
          .toEqual({ ...onlyMessages, drawer: false });

        const before = desk.count();
        press(
          retryOf("panel", language),
          `${failed}: the panel's ${words.retry}`,
        );
        await pause();
        expect
          .soft(
            desk.since(before),
            `${failed}: the panel's Try again reads the panel only`,
          )
          .toEqual(["calendar 14", "bookings"]);
        expect
          .soft(
            panelNow(language, done),
            `${failed}, Try again reads: "${done}" stays and no old number or guest comes back`,
          )
          .toEqual({ ...onlyMessages, loading: 1, failed: 0 });
        await desk.finish();
        expect
          .soft(
            {
              done: screen.queryAllByText(done).length,
              number: tileNumber(name),
              failed: notices(language).panel,
            },
            `${failed}, then Try again worked: "${done}" stays and ${name} shows ${tileNumber(name)}, expected 0`,
          )
          .toEqual({ done: 1, number: "0", failed: 0 });
        press(tile(name), `${failed}, then Try again worked: ${name}`);
        expect
          .soft(
            {
              left: buttonsOf(step.guest),
              staying: drawerOf(language)?.textContent.includes(
                words.staying(step.staying),
              ),
            },
            `${failed}, then Try again worked: the Today panel has no button for ${step.guest} and says "${words.staying(step.staying)}"`,
          )
          .toEqual({ left: [], staying: true });
      }

      /** Later was pressed: the Calendar is back and the panel's read still runs. */
      const openWhilePanelReads = async () => {
        const desk = await openDesk("en");
        press(screen.queryByRole("button", { name: /Later/ }), "Later");
        await pause();
        await desk.end(true);
        const old = desk.running();
        expect(
          old.map((read) => read.name),
          "Later: the panel reads after the Calendar",
        ).toEqual(["calendar 14", "bookings"]);
        const dialog = await askStep(CHECK_OUT, "en");
        return { desk, old, dialog };
      };
      const { guest } = CHECK_OUT;
      const { button, ask } = CHECK_OUT.en;

      const late = await openWhilePanelReads();
      await saveStep(late.desk.api, CHECK_OUT, late.dialog);
      await late.desk.end(true, late.old);
      const back = buttonsOf(guest);
      expect
        .soft(
          { button: back, number: tileNumber("Leaving today") },
          `check-out of ${guest} saved, then a panel read from before it came back: "${button}" ${back.length > 0 ? "shows" : "does not show"} for ${guest}`,
        )
        .toEqual({ button: [], number: "no number" });
      await late.desk.finish();
      expect
        .soft(
          tileNumber("Leaving today"),
          `check-out of ${guest} saved: Leaving today after the new read`,
        )
        .toBe("0");

      const open = await openWhilePanelReads();
      await open.desk.end(false, open.old);
      const stays = screen.queryByRole("dialog", { name: ask }) !== null;
      expect
        .soft(
          stays,
          `a panel read failed while the dialog "${ask}" was open: the dialog ${stays ? "stays open" : "closed by itself"}`,
        )
        .toBe(true);
    });

    // T09e (UX-45, DL-395): a step or a read with no clear answer. The steps go through the real
    // client, so a test gives what the network gives.
    afterEach(() => {
      document.removeEventListener("click", focusPressed, true);
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });
    const SAYS = {
      en: {
        unknown:
          "The app did not get a clear answer, so it is not known if this was saved. Reload the page and check before you try again.",
        notSaved: "This was not saved. Check the connection and try again.",
        stale: "This booking changed meanwhile. It is shown as it is now.",
        notNow: "This cannot be done now. The booking is shown as it is now.",
        noRight: "Your account may not do this step.",
        refused: "This step could not be saved. Check what you entered.",
      },
      km: {
        unknown:
          "កម្មវិធីមិនបានទទួលចម្លើយច្បាស់លាស់ទេ ដូច្នេះមិនដឹងថាបានរក្សាទុកឬអត់។ សូមផ្ទុកទំព័រឡើងវិញ ហើយពិនិត្យមើលមុនពេលអ្នកព្យាយាមម្តងទៀត។",
        notSaved: "មិនបានរក្សាទុកទេ។ ពិនិត្យការតភ្ជាប់ ហើយសាកម្តងទៀត។",
        stale: "ការកក់នេះបានផ្លាស់ប្តូរ។ វាត្រូវបានបង្ហាញដូចឥឡូវនេះ។",
        notNow: "មិនអាចធ្វើបានឥឡូវនេះទេ។ ការកក់ត្រូវបានបង្ហាញដូចឥឡូវនេះ។",
        noRight: "គណនីរបស់អ្នកមិនអាចធ្វើជំហាននេះបានទេ។",
        refused: "ម៉ាស៊ីនមេបានបដិសេធជំហាននេះ។ ពិនិត្យអ្វីដែលអ្នកបានវាយ។",
      },
    };
    type Said = keyof (typeof SAYS)["en"];
    /** The start of a sentence, for a short failure message. */
    const startOf = (sentence: string) => `${sentence.slice(0, 24)}…`;
    /** Which of those sentences an element shows in full, each by its start. */
    function saidIn(element: Element, language: Words): string {
      const shown = Object.values(SAYS[language]).filter((sentence) =>
        element.textContent.includes(sentence),
      );
      return shown.length === 0 ? "nothing" : shown.map(startOf).join(" + ");
    }

    type Answer = () => Promise<Response>;
    const lost: Answer = () => Promise.reject(new TypeError("Failed to fetch"));
    const answers =
      (status: number, body: string): Answer =>
      () =>
        Promise.resolve(new Response(body, { status }));
    const refuses = (status: number) =>
      answers(
        status,
        JSON.stringify({ error: { code: "REFUSED", message: "Refused" } }),
      );
    const unreadable = answers(200, "<html></html>");
    /** Answers each step that is sent, after the server did its part; keeps what was sent. */
    function network(answer: Answer, server: () => void): string[] {
      const sent: string[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn((path: string, init?: RequestInit) => {
          if (init?.method !== "POST") return lost();
          sent.push(path);
          server();
          return answer();
        }),
      );
      return sent;
    }
    const TOKEN = "__Host-prm_csrf=token-1";
    function signInToken(cookie: string) {
      vi.spyOn(document, "cookie", "get").mockReturnValue(cookie);
    }

    /**
     * The cases of one test. A case compares what each part shows with what it should show. The
     * test fails once: every wrong part of the first two wrong cases, and the names of the others.
     */
    function caseList() {
      const cases: { where: string; wrong: string[] }[] = [];
      return {
        oneCase: (where: string) => {
          const wrong: string[] = [];
          return {
            measure: (part: string, found: unknown, expected: unknown) => {
              const is = JSON.stringify(found);
              const right = JSON.stringify(expected);
              if (is !== right) wrong.push(`${part} ${is}, expected ${right}`);
            },
            report: () => {
              if (wrong.length > 0) cases.push({ where, wrong });
            },
          };
        },
        reportAll: () => {
          const lines = cases.map(({ where, wrong }, index) =>
            index < 2 ? `${where}: ${wrong.join("; ")}` : `also: ${where}`,
          );
          expect(cases.length, `the wrong cases:\n${lines.join("\n")}\n`).toBe(
            0,
          );
        },
      };
    }

    /** A browser gives a pressed button the focus; jsdom does not. */
    function focusPressed(event: Event) {
      if (event.target instanceof Element)
        event.target.closest("button")?.focus();
    }
    const PANEL_CONTENT = "the content of the Today panel";
    function focusPlace(language: Words): string {
      const place = document.activeElement;
      if (place === null || place === document.body) return "nowhere";
      if (place === drawerOf(language)?.querySelector(".ss-today"))
        return PANEL_CONTENT;
      return `the ${place.tagName.toLowerCase()} ${place.textContent}`;
    }
    const submitOf = (dialog: HTMLElement) =>
      dialog.querySelector<HTMLButtonElement>('button[type="submit"]');
    const onOrOff = (button: HTMLButtonElement | null | undefined) =>
      button == null ? "gone" : button.disabled ? "off" : "on";
    /** Waits until the step has its answer; Cancel is off while it runs. */
    async function stepEnds(dialog: HTMLElement) {
      await waitFor(() => {
        const cancel = dialog.querySelector<HTMLButtonElement>(
          ".ui-dlg-buttons button",
        );
        expect(
          dialog.isConnected && cancel?.disabled === true,
          "the step has its answer",
        ).toBe(false);
      });
      await pause();
    }
    async function sendStep(dialog: HTMLElement) {
      for (const box of within(dialog).queryAllByRole<HTMLInputElement>(
        "checkbox",
      ))
        if (!box.checked) fireEvent.click(box);
      press(submitOf(dialog), "The dialog's button");
      await stepEnds(dialog);
    }
    const guestId = (step: typeof CHECK_OUT) =>
      step.name === "check-in" ? "b-1" : "b-3";
    const doneStatus = (step: typeof CHECK_OUT) =>
      step.name === "check-in" ? "CHECKED_IN" : "CHECKED_OUT";
    /** The Today panel's desk, its steps sent by the real client. */
    async function openRealDesk(
      step: typeof CHECK_OUT,
      language: Words,
      answer: Answer,
      changed: Partial<Booking>,
    ) {
      const desk = await openDesk(language);
      vi.mocked(desk.api.step).mockImplementation(shortStaysApi.step);
      const sent = network(answer, () => {
        desk.change(guestId(step), changed);
      });
      const dialog = await askStep(step, language);
      return { desk, sent, dialog };
    }
    /** The panel while it reads again: nothing old, and one "Loading…". */
    const READING = {
      done: 0,
      numbers: 0,
      rows: [] as string[],
      loading: 1,
      failed: 0,
    };
    const CALENDAR_THEN_PANEL = ["calendar 7", "calendar 14", "bookings"];

    it("TEST-FE-2836 (UX-42, UX-45, T09e) a check-in or check-out in the Today panel with no clear answer says it is not known if it was saved, and cannot be sent again; Cancel and Escape take the old numbers and guests away, read again and keep the focus in the panel; a step that was never sent still says it was not saved", async () => {
      document.addEventListener("click", focusPressed, true);
      const { oneCase, reportAll } = caseList();
      for (const { step, language } of STEP_CASES) {
        const { tile: name, button, ask, done } = step[language];
        const saved = { status: doneStatus(step), version: 9 } as const;
        for (const { how, answer, changed, close } of [
          {
            how: "connection lost, the step is saved",
            answer: lost,
            changed: saved,
            close: "Cancel",
          },
          {
            how: "an answer that cannot be read, the step is saved",
            answer: unreadable,
            changed: saved,
            close: "Escape",
          },
          {
            how: "503, the step is not saved",
            answer: refuses(503),
            changed: {},
            close: "Cancel",
          },
        ]) {
          signInToken(TOKEN);
          const { desk, sent, dialog } = await openRealDesk(
            step,
            language,
            answer,
            changed,
          );
          const { measure, report } = oneCase(
            `(${language}) ${step.name} of ${step.guest}, ${how}`,
          );
          let before = desk.count();
          await sendStep(dialog);
          measure(
            "the dialog says",
            saidIn(dialog, language),
            startOf(SAYS[language].unknown),
          );
          measure(
            "the dialog's whole message",
            within(dialog).queryByRole("alert")?.textContent ?? "none",
            SAYS[language].unknown,
          );
          measure("its button is", onOrOff(submitOf(dialog)), "off");
          // A changed tick does not turn the button on again.
          for (const box of within(dialog).queryAllByRole("checkbox")) {
            fireEvent.click(box);
            fireEvent.click(box);
          }
          press(submitOf(dialog), "The dialog's button");
          await stepEnds(dialog);
          measure("pressed twice, the times it was sent:", sent.length, 1);
          measure(
            "the reads while the dialog is open:",
            desk.since(before),
            [],
          );

          before = desk.count();
          if (close === "Escape")
            fireEvent.keyDown(document, { key: "Escape" });
          else
            press(
              dialog.querySelector(".ui-dlg-buttons button"),
              "The dialog's Cancel",
            );
          await pause();
          measure(
            `after ${close} the dialog is open:`,
            screen.queryByRole("dialog", { name: ask }) !== null,
            false,
          );
          measure(`${close} started the reads`, desk.since(before), [
            "calendar 7",
          ]);
          measure(
            `after ${close} the panel shows`,
            panelNow(language, done),
            READING,
          );
          measure(
            `after ${close} the focus is on`,
            focusPlace(language),
            PANEL_CONTENT,
          );
          await desk.finish();
          measure(
            `the reads after ${close}:`,
            desk.since(before),
            CALENDAR_THEN_PANEL,
          );
          const gone = changed === saved;
          measure(
            `read again, "${name}" shows`,
            tileNumber(name),
            gone ? "0" : "1",
          );
          measure(
            `read again, the guest's buttons:`,
            buttonsOf(step.guest),
            gone ? [] : [button],
          );
          measure(
            "read again, the focus is on",
            focusPlace(language),
            PANEL_CONTENT,
          );
          report();
        }

        // Nothing left the app: "not saved" is true, and the step can be sent again.
        signInToken("");
        const { desk, sent, dialog } = await openRealDesk(
          step,
          language,
          lost,
          {},
        );
        const { measure, report } = oneCase(
          `(${language}) ${step.name} of ${step.guest}, never sent (no sign-in token)`,
        );
        const before = desk.count();
        await sendStep(dialog);
        measure("the times it was sent:", sent.length, 0);
        measure(
          "the dialog says",
          saidIn(dialog, language),
          startOf(SAYS[language].notSaved),
        );
        measure("its button is", onOrOff(submitOf(dialog)), "on");
        press(
          dialog.querySelector(".ui-dlg-buttons button"),
          "The dialog's Cancel",
        );
        await pause();
        measure("the reads after Cancel:", desk.since(before), []);
        measure("after Cancel the guest's buttons:", buttonsOf(step.guest), [
          button,
        ]);
        report();
      }
      reportAll();
    });

    it("TEST-FE-2838 (UX-42, UX-45, T09e) a check-in or check-out in the Today panel refused with 409 or 412 closes its dialog, reads again and says why above the new list, with the guest's name and the focus in the panel; the message goes with the panel or the next step; after another refusal the dialog stays and nothing is read", async () => {
      document.addEventListener("click", focusPressed, true);
      signInToken(TOKEN);
      const { oneCase, reportAll } = caseList();
      /** The message about a refused step in the open Today panel: its text and its bold part. */
      const message = (language: Words, sentence: string) => {
        const notice = Array.from(
          drawerOf(language)?.querySelectorAll(".ui-notice.warn") ?? [],
        ).find((each) => each.textContent.includes(sentence));
        return {
          text: notice?.textContent.trim() ?? "nothing",
          bold: notice?.querySelector("b")?.textContent ?? "nothing",
        };
      };
      const showsSentence = (sentence: string) =>
        document.body.textContent.includes(sentence);

      for (const { step, language } of STEP_CASES) {
        const { tile: name, button, ask, done } = step[language];
        const words = PANEL_WORDS[language];
        for (const { status, says, changed } of [
          // Another person moved the times; the guest still has the step to do.
          {
            status: 412,
            says: "stale",
            changed: { version: 9, check_in_time: 900, check_out_time: 900 },
          },
          // Another person did the step already.
          {
            status: 409,
            says: "notNow",
            changed: { version: 9, status: doneStatus(step) },
          },
        ] as const) {
          const sentence = SAYS[language][says];
          const { desk, dialog } = await openRealDesk(
            step,
            language,
            refuses(status),
            changed,
          );
          const { measure, report } = oneCase(
            `(${language}) ${step.name} of ${step.guest} refused with ${String(status)}`,
          );
          const before = desk.count();
          await sendStep(dialog);
          const open = screen.queryByRole("dialog", { name: ask }) !== null;
          measure("the old dialog is open:", open, false);
          measure("the panel and the Calendar started", desk.since(before), [
            "calendar 7",
          ]);
          measure("the panel shows", panelNow(language, done), READING);
          const right = { text: `${ask} ${sentence}`, bold: ask };
          measure("the panel says", message(language, sentence), right);
          measure("the focus is on", focusPlace(language), PANEL_CONTENT);
          await desk.finish();
          measure(
            "all the reads after it:",
            desk.since(before),
            CALENDAR_THEN_PANEL,
          );
          measure(
            "read again, the panel says",
            message(language, sentence),
            right,
          );
          measure(
            "read again, the focus is on",
            focusPlace(language),
            PANEL_CONTENT,
          );
          const row = panelNow(language, done).rows.find((each) =>
            each.includes(step.guest),
          );
          measure(
            "read again, the guest's row shows the new time:",
            row?.includes("15:00") ?? "no row",
            status === 412 ? true : "no row",
          );
          measure(
            `read again, "${name}" shows`,
            tileNumber(name),
            status === 412 ? "1" : "0",
          );
          // With the old dialog still open there is no panel to go on with.
          if (!open && status === 412) {
            const again = await askStep(step, language);
            measure(
              "the next step is open, the message shows:",
              showsSentence(sentence),
              false,
            );
            measure(
              "the next step is open, the ticks made:",
              again.querySelectorAll("input:checked").length,
              0,
            );
            await sendStep(again);
            measure(
              "the next step sends the version",
              vi.mocked(desk.api.step).mock.calls.at(-1)?.[3]?.version,
              9,
            );
          }
          if (!open && status === 409) {
            press(
              screen.queryByRole("button", { name: words.close }),
              words.close,
            );
            measure(
              "the panel is closed, the message shows:",
              showsSentence(sentence),
              false,
            );
            press(tile(name), name);
            measure(
              "the panel is opened again, the message shows:",
              showsSentence(sentence),
              false,
            );
          }
          report();
        }

        for (const { status, says } of [
          { status: 403, says: "noRight" },
          { status: 422, says: "refused" },
          { status: 401, says: "notSaved" },
        ] as const) {
          const { desk, sent, dialog } = await openRealDesk(
            step,
            language,
            refuses(status),
            {},
          );
          const { measure, report } = oneCase(
            `(${language}) ${step.name} of ${step.guest} refused with ${String(status)}`,
          );
          const before = desk.count();
          await sendStep(dialog);
          measure("the times it was sent:", sent.length, 1);
          measure(
            "the dialog says",
            saidIn(dialog, language),
            startOf(SAYS[language][says]),
          );
          measure("its button is", onOrOff(submitOf(dialog)), "on");
          press(
            dialog.querySelector(".ui-dlg-buttons button"),
            "The dialog's Cancel",
          );
          await pause();
          measure("the reads after Cancel:", desk.since(before), []);
          measure("after Cancel the guest's buttons:", buttonsOf(step.guest), [
            button,
          ]);
          report();
        }
      }

      // The panel's read after the refusal fails: the message, the notice and Try again.
      const { ask, done } = CHECK_OUT.en;
      const { desk, dialog } = await openRealDesk(
        CHECK_OUT,
        "en",
        refuses(412),
        { version: 9 },
      );
      const { measure, report } = oneCase(
        `(en) check-out of ${CHECK_OUT.guest} refused with 412, the panel's read after it failed`,
      );
      await sendStep(dialog);
      await desk.finish((read) => read.name !== "bookings");
      measure("the panel says", message("en", SAYS.en.stale), {
        text: `${ask} ${SAYS.en.stale}`,
        bold: ask,
      });
      measure("the panel shows", panelNow("en", done), {
        ...READING,
        loading: 0,
        failed: 1,
      });
      measure("Try again shows:", retryOf("panel", "en") !== undefined, true);
      report();
      reportAll();
    });

    it("TEST-FE-2840 (UX-45, T09e) a step on the page of one booking with no clear answer says it is not known if it was saved; after it, and after a 409 or 412, the booking is read again and no step can be sent until a read works, what was typed stays, and a read that fails says so with Try again; after another refusal, or a step that was never sent, nothing is read", async () => {
      interface PageStep {
        name: string;
        en: string;
        km: string;
        booking: Booking;
        /** The booking once the step is saved: the button is gone. */
        saved: Partial<Booking>;
        /** A field the desk typed in before it pressed the button. */
        field?: string;
        prepare?: () => void;
      }
      const damage: Booking["damages"][number] = {
        damage_id: "dm-1",
        description: "Broken lamp",
        amount_usd_cents: 1500,
        status: "WAITING",
        decided_at: null,
        decision_note: null,
        from_deposit_usd_cents: 0,
        invoice_id: null,
        invoice_number: null,
      };
      const bill: PageStep = {
        name: "bill",
        en: "Make the Invoice",
        km: "ចេញវិក្កយបត្រ",
        booking: BOOKING,
        saved: { payment: "UNPAID", invoice: INVOICE },
        field: "ss-can-why",
      };
      const steps: PageStep[] = [
        bill,
        {
          name: "deposit",
          en: "Take the deposit",
          km: "ទទួលប្រាក់កក់",
          booking: BOOKING,
          saved: { deposit: DEPOSIT },
          field: "ss-dep-ref",
          prepare: () => {
            press(
              document.querySelectorAll('input[name="ss-dep-kind"]')[1],
              "Card hold",
            );
          },
        },
        {
          name: "deposit/end",
          en: "Return the deposit",
          km: "ប្រគល់ប្រាក់កក់វិញ",
          booking: checkedOut({ room_check: ROOM_DONE }),
          saved: { deposit: { ...DEPOSIT, status: "RETURNED" } },
        },
        {
          name: "cancel",
          en: "Cancel the booking",
          km: "លុបចោលការកក់",
          booking: BOOKING,
          saved: { status: "CANCELLED" },
          field: "ss-can-why",
        },
        {
          name: "decide",
          en: "Charge the guest",
          km: "គិតថ្លៃភ្ញៀវ",
          booking: checkedOut({ room_check: ROOM_DONE, damages: [damage] }),
          saved: { damages: [{ ...damage, status: "APPROVED" }] },
          field: "ss-dmg-dm-1",
        },
      ];
      const TYPED = "Typed by the desk";
      const { oneCase, reportAll } = caseList();

      const check = async (
        step: PageStep,
        language: Words,
        how: string,
        {
          answer,
          says,
          server = "same",
          readsAgain = true,
          readFails = false,
          cookie = TOKEN,
        }: {
          answer: Answer;
          says: Said;
          /** The booking after the step was sent. */
          server?: "saved" | "changed" | "same";
          readsAgain?: boolean;
          readFails?: boolean;
          cookie?: string;
        },
      ) => {
        cleanup();
        window.location.hash = "#/shortstays/st:b-1";
        signInToken(cookie);
        const words = PANEL_WORDS[language];
        let booking = step.booking;
        const reads: ((works: boolean) => void)[] = [];
        const api = fakeApi({
          get: vi.fn(() => {
            const found = booking;
            return new Promise<Booking>((resolve, reject) => {
              reads.push((works) => {
                if (works) resolve(found);
                else reject(new ShortStaysError());
              });
            });
          }),
          step: vi.fn(shortStaysApi.step),
          decide: vi.fn(shortStaysApi.decide),
        });
        // The answer waits, so the test sees which controls a running step turns off.
        let release: () => void = () => undefined;
        const waits = new Promise<void>((resolve) => {
          release = resolve;
        });
        network(
          () => waits.then(answer),
          () => {
            if (server !== "same")
              booking = {
                ...booking,
                ...(server === "saved" ? step.saved : {}),
                version: 9,
              };
          },
        );
        show({
          api,
          language,
          capabilities: new Set([...DESK, "damage_charges.bill"]),
        });
        const endRead = (works: boolean) =>
          pause(() => {
            reads.at(-1)?.(works);
          });
        await pause();
        await endRead(true);

        const button = () =>
          Array.from(document.querySelectorAll("button")).find(
            (each) => each.textContent === step[language],
          );
        const typed = () =>
          step.field === undefined
            ? TYPED
            : (document.getElementById(step.field) as HTMLInputElement | null)
                ?.value;
        step.prepare?.();
        if (step.field !== undefined)
          fireEvent.change(byId(step.field), { target: { value: TYPED } });
        const enabled = Array.from(
          document.querySelectorAll<
            HTMLButtonElement | HTMLInputElement | HTMLSelectElement
          >(".ui-split :is(button, input, select)"),
        ).filter((each) => !each.disabled);
        const pressed = button();
        press(pressed, step[language]);
        /** The controls of the steps: a running step turns them off. */
        const controls = enabled.filter((each) => each.disabled);
        expect(
          controls.some((each) => each === pressed),
          `${step.name}: "${step[language]}" is off while the step runs`,
        ).toBe(true);
        const on = () =>
          controls.filter((each) => each.isConnected && !each.disabled).length;
        const times = (sentence: string) =>
          screen.queryAllByText(sentence).length;

        release();
        await waitFor(() => {
          expect(
            saidIn(document.body, language),
            `${step.name}, ${how}: the page says something`,
          ).not.toBe("nothing");
        });
        await pause();
        const { measure, report } = oneCase(
          `(${language}) ${step.name}, ${how}`,
        );
        const sentence = startOf(SAYS[language][says]);
        const said = () => saidIn(document.body, language);
        measure("the page says", said(), sentence);
        measure(
          "the booking was read again, times:",
          reads.length - 1,
          readsAgain ? 1 : 0,
        );
        measure(
          `of ${String(controls.length)} step buttons and fields, on:`,
          on(),
          readsAgain ? 0 : controls.length,
        );
        measure(
          `"${words.loading}" shows, times:`,
          times(words.loading),
          readsAgain ? 1 : 0,
        );
        measure("what was typed:", typed(), TYPED);
        if (!readsAgain) {
          report();
          return;
        }

        if (readFails) {
          await endRead(false);
          const retry = screen.queryByRole("button", { name: words.retry });
          measure("the read failed, the page says", said(), sentence);
          measure(
            `the read failed, "${words.failed}" and "${words.retry}" show:`,
            [times(words.failed), retry !== null],
            [1, true],
          );
          measure("the read failed, step controls on:", on(), 0);
          measure("the read failed, what was typed:", typed(), TYPED);
          if (retry !== null) press(retry, words.retry);
          await pause();
          measure(
            `${words.retry}: the booking was read again, times:`,
            reads.length - 1,
            2,
          );
          measure(
            `${words.retry}: "${words.loading}" and "${words.failed}" show:`,
            [times(words.loading), times(words.failed)],
            [1, 0],
          );
          measure(`${words.retry}: step controls on:`, on(), 0);
        }

        await endRead(true);
        measure("a read worked, the page says", said(), sentence);
        measure(
          `a read worked, "${words.loading}" and "${words.failed}" show:`,
          [times(words.loading), times(words.failed)],
          [0, 0],
        );
        measure(
          `a read worked, "${step[language]}" is`,
          onOrOff(button()),
          server === "saved" ? "gone" : "on",
        );
        if (server === "same") {
          measure("a read worked, step controls on:", on(), controls.length);
          measure("a read worked, what was typed:", typed(), TYPED);
        }
        report();
      };

      for (const language of ["en", "km"] as const) {
        for (const step of steps) {
          await check(step, language, "connection lost, the step is saved", {
            answer: lost,
            says: "unknown",
            server: "saved",
          });
          await check(step, language, "503, the step is not saved", {
            answer: refuses(503),
            says: "unknown",
          });
        }
        await check(bill, language, "an answer that cannot be read", {
          answer: unreadable,
          says: "unknown",
          server: "saved",
        });
        await check(bill, language, "connection lost, then the read failed", {
          answer: lost,
          says: "unknown",
          readFails: true,
        });
        await check(bill, language, "refused with 412", {
          answer: refuses(412),
          says: "stale",
          server: "changed",
        });
        await check(bill, language, "refused with 412, then the read failed", {
          answer: refuses(412),
          says: "stale",
          server: "changed",
          readFails: true,
        });
        await check(bill, language, "refused with 409", {
          answer: refuses(409),
          says: "notNow",
          server: "saved",
        });
        for (const [status, says] of [
          [403, "noRight"],
          [422, "refused"],
          [401, "notSaved"],
        ] as const)
          await check(bill, language, `refused with ${String(status)}`, {
            answer: refuses(status),
            says,
            readsAgain: false,
          });
        await check(bill, language, "never sent (no sign-in token)", {
          answer: lost,
          says: "notSaved",
          readsAgain: false,
          cookie: "",
        });
      }
      reportAll();
    });

    it("TEST-FE-2842 (UX-45, T09e) when only the read of the booking sites fails, the Online card says so with Try again, which reads the whole panel; an empty list still says there are no calendar links, and a person who may not see the sites has no card", async () => {
      const ONLINE = {
        en: { name: "Online", none: "No calendar links yet" },
        km: { name: "អនឡាញ", none: "មិនទាន់មានតំណប្រតិទិន" },
      };
      const site: SiteCalendar = {
        calendar_id: "c-1",
        unit_id: "u-501",
        unit_number: "U501",
        site_name: "Agoda",
        import_url: "https://agoda.example/ical/1",
        active: true,
        last_read_at: "2026-11-04T03:00:00Z",
        last_read_ok: true,
        last_error: null,
        version: 2,
        holds: 0,
      };
      const { oneCase, reportAll } = caseList();
      for (const language of ["en", "km"] as const) {
        const words = PANEL_WORDS[language];
        const { name, none } = ONLINE[language];
        const openSites = async (
          read: () => Promise<SiteCalendar[]>,
          rights = [...DESK, "short_stays.approve"],
        ) => {
          cleanup();
          window.location.hash = "#/shortstays";
          const desk = heldDesk();
          vi.mocked(desk.api.siteCalendars).mockImplementation(read);
          show({ api: desk.api, language, capabilities: new Set(rights) });
          await desk.finish();
          return desk;
        };
        /** What the card says, where it leads, its colour and its button. */
        const card = () => {
          const found = tile(name);
          if (found === undefined) return "no card";
          const text = found.textContent;
          return {
            says: [none, words.failed, "04/11 10:00"].filter((each) =>
              text.includes(each),
            ),
            link:
              (found.closest("a") ?? found.querySelector("a"))?.getAttribute(
                "href",
              ) ?? "no link",
            warn: found.classList.contains("warn"),
            retry: Array.from(found.querySelectorAll("button")).map(
              (each) => each.textContent,
            ),
          };
        };
        const otherCards = () =>
          Array.from(document.querySelectorAll(".ss-kpi"))
            .filter((each) => each !== tile(name))
            .map((each) => each.querySelector("b")?.textContent);
        const good = { link: "#/settings/sites", warn: false, retry: [] };

        let works = false;
        const desk = await openSites(() =>
          works
            ? Promise.resolve([site])
            : Promise.reject(new ShortStaysError(503)),
        );
        const failed = oneCase(
          `(${language}) only the booking sites read failed`,
        );
        failed.measure(`the ${name} card is`, card(), {
          says: [words.failed],
          link: "no link",
          warn: true,
          retry: [words.retry],
        });
        // Tonight, arriving, leaving, not paid.
        failed.measure("the other cards show", otherCards(), [
          "1",
          "1",
          "1",
          "0",
        ]);
        const retry = tile(name)?.querySelector("button");
        if (retry != null) {
          works = true;
          const before = desk.count();
          press(retry, words.retry);
          await pause();
          failed.measure(
            `${words.retry} started the reads`,
            desk.since(before),
            ["calendar 14", "bookings"],
          );
          failed.measure(
            `${words.retry}: "${words.loading}" shows, times:`,
            screen.queryAllByText(words.loading).length,
            1,
          );
          await desk.finish();
          failed.measure(`${words.retry} worked, the ${name} card is`, card(), {
            says: ["04/11 10:00"],
            ...good,
          });
        }
        failed.report();

        await openSites(() => Promise.resolve([]));
        const empty = oneCase(`(${language}) no booking site has a link`);
        empty.measure(`the ${name} card is`, card(), { says: [none], ...good });
        empty.report();

        await openSites(
          () => Promise.reject(new ShortStaysError(403)),
          [...DESK],
        );
        const noRight = oneCase(
          `(${language}) a person who may not see the booking sites`,
        );
        noRight.measure(`the ${name} card is`, card(), "no card");
        noRight.measure("the cards show", otherCards(), ["1", "1", "1", "0"]);
        noRight.measure(
          `"${words.failed}" shows, times:`,
          notices(language).panel,
          0,
        );
        noRight.report();
      }
      reportAll();
    });

    it("TEST-FE-2844 (UX-45, T09e) Later or Earlier, and then the panel's read fails: the old numbers go, and the notice and Try again show", async () => {
      const { failed, retry } = PANEL_WORDS.en;
      for (const way of ["Later", "Earlier"]) {
        const desk = await openDesk("en");
        press(
          screen.queryByRole("button", { name: new RegExp(`^${way}`) }),
          way,
        );
        await pause();
        await desk.end(true);
        expect(
          desk.running().map((read) => read.name),
          `${way}: the Calendar's read worked and the panel reads`,
        ).toEqual(["calendar 14", "bookings"]);
        const numbers = () => document.querySelectorAll(".ss-kpi").length;
        // The same count sees the old numbers while the read runs.
        expect(numbers(), `${way}: the numbers while the panel reads`).toBe(4);
        await desk.end(false);
        const says = notices("en");
        const again = retryOf("panel", "en") !== undefined;
        expect
          .soft(
            { numbers: numbers(), ...says, again },
            `${way}, then the panel's read failed: ${String(numbers())} old numbers still show and ${says.panel === 0 ? "no notice" : "the notice"}${again ? `, with "${retry}"` : ""}, expected 0 numbers and "${failed}"`,
          )
          .toEqual({ numbers: 0, calendar: 0, panel: 1, again: true });
      }
    });

    it("TEST-FE-2846 (UX-42, UX-45, T09e) when a step on the page of one booking does not go through, the page moves to the message and the focus goes to it, also when the same message comes a second time and after Try again; what was typed stays, and a step that works does not move the page", async () => {
      document.addEventListener("click", focusPressed, true);
      const MESSAGE = "the message";
      const TYPED = "Typed by the desk";
      // The button of a card far under the message.
      const CANCEL = { en: "Cancel the booking", km: "លុបចោលការកក់" };
      const { oneCase, reportAll } = caseList();
      const placeOf = (place: Element | null, language: Words): string => {
        if (place === null || place === document.body) return "nowhere";
        const alert = place.closest('[role="alert"]');
        if (alert !== null && saidIn(alert, language) !== "nothing")
          return MESSAGE;
        return `the ${place.tagName.toLowerCase()} ${place.textContent}`;
      };

      const openBooking = async (
        language: Words,
        answer: Answer,
        cookie = TOKEN,
      ) => {
        cleanup();
        window.location.hash = "#/shortstays/st:b-1";
        signInToken(cookie);
        // jsdom has no scrollIntoView: this one keeps where the page moved to.
        let moves: string[] = [];
        Object.defineProperty(Element.prototype, "scrollIntoView", {
          configurable: true,
          value(this: Element) {
            moves.push(placeOf(this, language));
          },
        });
        const reads: ((works: boolean) => void)[] = [];
        const api = fakeApi({
          get: vi.fn(
            () =>
              new Promise<Booking>((resolve, reject) => {
                reads.push((works) => {
                  if (works) resolve(BOOKING);
                  else reject(new ShortStaysError());
                });
              }),
          ),
          step: vi.fn(shortStaysApi.step),
        });
        network(answer, () => undefined);
        show({ api, language });
        const endRead = (works: boolean) =>
          pause(() => {
            reads.at(-1)?.(works);
          });
        await pause();
        await endRead(true);
        const typed = () => (byId("ss-can-why") as HTMLInputElement).value;
        return {
          api,
          endRead,
          typed,
          moves: () => moves,
          /** Types the reason and presses "Cancel the booking", which takes the focus. */
          send: async () => {
            fireEvent.change(byId("ss-can-why"), { target: { value: TYPED } });
            moves = [];
            press(
              Array.from(document.querySelectorAll("button")).find(
                (each) => each.textContent === CANCEL[language],
              ),
              CANCEL[language],
            );
            await pause();
          },
          tryAgain: async () => {
            moves = [];
            const { retry } = PANEL_WORDS[language];
            press(screen.queryByRole("button", { name: retry }), retry);
            await pause();
          },
          /** Where the focus is, and where the page moved to last. */
          now: () => ({
            focus: placeOf(document.activeElement, language),
            moved: moves.at(-1) ?? "nowhere",
          }),
        };
      };
      const AT_MESSAGE = { focus: MESSAGE, moved: MESSAGE };

      try {
        for (const language of ["en", "km"] as const) {
          for (const { how, answer, says, readsAgain, cookie } of [
            { how: "503", answer: refuses(503), says: "unknown" },
            { how: "connection lost", answer: lost, says: "unknown" },
            { how: "refused with 412", answer: refuses(412), says: "stale" },
            { how: "refused with 409", answer: refuses(409), says: "notNow" },
            { how: "refused with 403", answer: refuses(403), says: "noRight" },
            { how: "refused with 422", answer: refuses(422), says: "refused" },
            { how: "refused with 401", answer: refuses(401), says: "notSaved" },
            {
              how: "never sent (no sign-in token)",
              answer: lost,
              says: "notSaved",
              cookie: "",
            },
          ].map((each) => ({
            cookie: TOKEN,
            ...each,
            says: each.says as Said,
            readsAgain: ["unknown", "stale", "notNow"].includes(each.says),
          }))) {
            const page = await openBooking(language, answer, cookie);
            const { measure, report } = oneCase(`(${language}) cancel, ${how}`);
            for (const time of ["the first time", "the second time"]) {
              await page.send();
              // The message is there: what is wrong after this is only where the desk is.
              expect(
                saidIn(document.body, language),
                `(${language}) cancel, ${how}, ${time}: the page says`,
              ).toBe(startOf(SAYS[language][says]));
              measure(`${time}:`, page.now(), AT_MESSAGE);
              measure(`${time}, what was typed:`, page.typed(), TYPED);
              if (readsAgain) {
                await page.endRead(true);
                measure(
                  `${time}, the booking was read again, the focus is on`,
                  page.now().focus,
                  MESSAGE,
                );
              }
            }
            report();
          }

          const retried = await openBooking(language, refuses(503));
          const again = oneCase(
            `(${language}) cancel, 503, then the read failed`,
          );
          await retried.send();
          for (const time of ["Try again", "Try again a second time"]) {
            await retried.endRead(false);
            await retried.tryAgain();
            again.measure(`${time}:`, retried.now(), AT_MESSAGE);
            again.measure(`${time}, what was typed:`, retried.typed(), TYPED);
          }
          again.report();

          const works = await openBooking(language, lost);
          const saved = oneCase(`(${language}) cancel, the step works`);
          vi.mocked(works.api.step).mockResolvedValueOnce({
            ...BOOKING,
            version: 9,
          });
          await works.send();
          expect(
            works.typed(),
            `(${language}) cancel, the step works: the new booking is on the page`,
          ).toBe("");
          saved.measure("the page moved to", works.moves(), []);
          saved.measure(
            "the messages on the page:",
            screen.queryAllByRole("alert").length,
            0,
          );
          saved.report();
        }
      } finally {
        Reflect.deleteProperty(Element.prototype, "scrollIntoView");
      }
      reportAll();
    });
  });

  describe("Bookings and Housekeeping (owner 13/11/2026)", () => {
    const stay = (
      id: string,
      number: string,
      guest: string,
      unit: string,
      status: Booking["status"],
    ): Booking => ({
      ...BOOKING,
      booking_id: id,
      booking_number: number,
      guest_name: guest,
      unit_number: unit,
      status,
    });

    it("TEST-FE-2200 the Bookings search finds a guest, booking number or Unit, and the status counts follow it", async () => {
      const api = fakeApi({
        list: vi.fn(() =>
          Promise.resolve([
            stay("b-1", "ST260001", "Sok Dara", "U101", "BOOKED"),
            stay("b-2", "ST260002", "Kim Lina", "U102", "CHECKED_IN"),
            stay("b-3", "ST260003", "Sok Vanna", "U305", "CHECKED_IN"),
          ]),
        ),
      });
      show({ api });
      fireEvent.click(await screen.findByRole("link", { name: "Bookings" }));
      const box = await screen.findByRole("searchbox", {
        name: "Search guest, phone, booking or Unit",
      });
      const numbers = () =>
        screen
          .getAllByRole("row")
          .slice(1)
          .map((row) => within(row).getAllByRole("link")[0]?.textContent);
      expect(numbers()).toEqual(["ST260001", "ST260002", "ST260003"]);
      fireEvent.change(box, { target: { value: "sok" } });
      expect(numbers()).toEqual(["ST260001", "ST260003"]);
      const status = screen.getByRole("group", { name: "Status" });
      expect(
        within(status).getByRole("button", { name: /All/ }),
      ).toHaveTextContent("2");
      fireEvent.change(box, { target: { value: "u305" } });
      expect(numbers()).toEqual(["ST260003"]);
      fireEvent.change(box, { target: { value: "260002" } });
      expect(numbers()).toEqual(["ST260002"]);
    });

    it("TEST-FE-2201 Housekeeping lists a late task first in red, folds done and skipped tasks, and shows no booking number or guest name", async () => {
      const task = (
        id: string,
        unit: string,
        status: "TO_DO" | "DONE" | "SKIPPED",
        late: boolean,
      ) => ({
        task_id: id,
        kind: "DAILY_CLEAN" as const,
        task_on: late ? "2026-11-03" : "2026-11-04",
        status,
        note: null,
        done_at: null,
        unit_id: `u-${unit}`,
        unit_number: unit,
        booking_id: `b-${id}`,
        booking_number: `ST26000${id}`,
        guest_name: "Lim Dara",
        late,
        assigned_to: null,
        assigned_name: null,
        done_by_name: null,
        problem_found_at: null,
        problem_found_by_name: null,
      });
      const day = {
        day: "2026-11-04",
        today: "2026-11-04",
        tasks: [
          task("1", "U501", "TO_DO", false),
          task("2", "U502", "DONE", false),
          task("3", "U503", "TO_DO", true),
        ],
        cleaners: [],
      };
      show({
        api: fakeApi({ cleaning: vi.fn(() => Promise.resolve(day)) }),
        capabilities: new Set([...DESK, "short_stays.housekeeping"]),
      });
      fireEvent.click(
        await screen.findByRole("link", { name: "Housekeeping" }),
      );
      const list = await screen.findByRole("list", { name: "Housekeeping" });
      const rows = within(list).getAllByRole("listitem");
      expect(rows.map((row) => row.textContent)).toEqual([
        expect.stringContaining("U503"),
        expect.stringContaining("U501"),
      ]);
      const [first] = rows;
      if (!first) throw new Error("no Housekeeping rows");
      expect(first).toHaveClass("late");
      expect(within(first).getByText("Late")).toBeInTheDocument();
      // Owner 14/11/2026 01:39: a task shows no booking number or guest name.
      expect(within(first).queryByRole("link")).toBeNull();
      expect(within(list).queryByText(/ST26000|Lim Dara/)).toBeNull();
      expect(screen.getByText("Finished (1)")).toBeInTheDocument();
      const done = screen.getByRole("list", { name: "Finished" });
      expect(done.closest("details")).not.toHaveAttribute("open");
      expect(within(done).getByText("U502")).toBeInTheDocument();
    });

    it("TEST-FE-2203 the Calendar leaves out a Unit leased for every day shown and a Unit not for rent; a Unit whose tenant moves out within the days shown stays", async () => {
      const base = calendar("2026-11-04", 14);
      const [free, laterLease] = base.units;
      if (free === undefined || laterLease === undefined)
        throw new Error("No sample Units");
      const unit = (
        number: string,
        extra: Partial<(typeof base.units)[number]>,
      ) => ({
        ...free,
        unit_id: `u-${number}`,
        unit_number: number,
        bookings: [],
        ...extra,
      });
      const units = [
        free,
        laterLease,
        unit("U601", {
          leases: [
            {
              lease_id: "l-6",
              start_date: "2026-06-01",
              end_date: "2027-05-31",
            },
          ],
        }),
        unit("U602", {
          leases: [
            {
              lease_id: "l-7",
              start_date: "2026-06-01",
              end_date: "2026-11-09",
            },
          ],
        }),
        unit("U603", { for_rent: false }),
      ];
      show({
        api: fakeApi({
          calendar: vi.fn((_: string, from: string, days: number) =>
            Promise.resolve({ ...calendar(from, days), units }),
          ),
        }),
      });
      const table = await screen.findByRole("table");
      expect(
        within(table).getByRole("row", { name: /U501/ }),
      ).toBeInTheDocument();
      expect(
        within(table).getByRole("row", { name: /U503/ }),
      ).toBeInTheDocument();
      expect(
        within(table).getByRole("row", { name: /U602/ }),
      ).toBeInTheDocument();
      expect(within(table).queryByRole("row", { name: /U601/ })).toBeNull();
      expect(within(table).queryByRole("row", { name: /U603/ })).toBeNull();
    });

    it("TEST-FE-2204 (DL-236) the front desk gives a task to a cleaner from the staff list, marks who has no Telegram, has no My tasks, and a finished task names who did it", async () => {
      const task = (
        id: string,
        unit: string,
        extra: Partial<CleaningTask> = {},
      ): CleaningTask => ({
        task_id: id,
        kind: "DAILY_CLEAN",
        task_on: "2026-11-04",
        status: "TO_DO",
        note: null,
        done_at: null,
        unit_id: `u-${unit}`,
        unit_number: unit,
        booking_id: `b-${id}`,
        booking_number: `ST26000${id}`,
        guest_name: "Lim Dara",
        late: false,
        assigned_to: null,
        assigned_name: null,
        done_by_name: null,
        problem_found_at: null,
        problem_found_by_name: null,
        ...extra,
      });
      const cleaners = [
        {
          employee_id: "e-1",
          name: "Chan Thida",
          name_km: "ចាន់ ធីតា",
          telegram: true,
        },
        {
          employee_id: "e-2",
          name: "Sok Mony",
          name_km: "សុខ មុនី",
          telegram: false,
        },
      ];
      const day = (tasks: CleaningTask[]): CleaningDay => ({
        day: "2026-11-04",
        today: "2026-11-04",
        tasks,
        cleaners,
      });
      const first = day([
        task("1", "U501"),
        task("2", "U502", {
          assigned_to: "e-2",
          assigned_name: "Sok Mony",
        }),
        task("3", "U503", {
          status: "DONE",
          done_at: "2026-11-04T02:00:00Z",
          done_by_name: "Chan Thida",
        }),
      ]);
      const given = day([
        task("1", "U501", { assigned_to: "e-1", assigned_name: "Chan Thida" }),
        ...first.tasks.slice(1),
      ]);
      const assignTask = vi.fn(() => Promise.resolve(given));
      show({
        api: fakeApi({
          cleaning: vi.fn(() => Promise.resolve(first)),
          assignTask,
        }),
        capabilities: new Set([...DESK, "short_stays.housekeeping"]),
      });
      fireEvent.click(
        await screen.findByRole("link", { name: "Housekeeping" }),
      );
      const list = await screen.findByRole("list", { name: "Housekeeping" });
      const u501 = within(list).getAllByRole("listitem")[0];
      if (u501 === undefined) throw new Error("No row");
      const box = within(u501).getByRole("combobox", { name: /Assign to/ });
      expect(
        within(box)
          .getAllByRole("option")
          .map((option) => option.textContent),
      ).toEqual(["Nobody yet", "Chan Thida", "Sok Mony (no Telegram)"]);
      fireEvent.change(box, { target: { value: "e-1" } });
      await waitFor(() => {
        expect(assignTask).toHaveBeenCalledWith("p-1", "1", "e-1");
      });
      await waitFor(() => {
        expect(
          screen.getAllByRole("combobox", { name: /Assign to/ })[0],
        ).toHaveValue("e-1");
      });
      expect(screen.getByText("Cleaned by Chan Thida")).toBeInTheDocument();
      // Owner card 14/11/2026: cleaners use the Staff bot, so there is no "My tasks".
      expect(screen.queryByRole("button", { name: "My tasks" })).toBeNull();
    });

    it("TEST-FE-2205 (DL-236) a housekeeper without the desk right sees who a task is given to, with no box", async () => {
      const day: CleaningDay = {
        day: "2026-11-04",
        today: "2026-11-04",
        cleaners: [
          {
            employee_id: "e-1",
            name: "Chan Thida",
            name_km: "ចាន់ ធីតា",
            telegram: true,
          },
        ],
        tasks: [
          {
            task_id: "1",
            kind: "DAILY_CLEAN",
            task_on: "2026-11-04",
            status: "TO_DO",
            note: null,
            done_at: null,
            unit_id: "u-501",
            unit_number: "U501",
            booking_id: "b-1",
            booking_number: "ST260001",
            guest_name: "Lim Dara",
            late: false,
            assigned_to: "e-1",
            assigned_name: "Chan Thida",
            done_by_name: null,
            problem_found_at: null,
            problem_found_by_name: null,
          },
        ],
      };
      show({
        api: fakeApi({ cleaning: vi.fn(() => Promise.resolve(day)) }),
        capabilities: new Set(["short_stays.read", "short_stays.housekeeping"]),
      });
      fireEvent.click(
        await screen.findByRole("link", { name: "Housekeeping" }),
      );
      expect(
        await screen.findByText("Given to Chan Thida"),
      ).toBeInTheDocument();
      expect(screen.queryByRole("combobox", { name: /Assign to/ })).toBeNull();
    });

    it("TEST-FE-2202 the Short stays tabs are the page head's links, as on Invoices, with the open one marked", async () => {
      window.location.hash = "#/shortstays?tab=list";
      show({ api: fakeApi({ list: vi.fn(() => Promise.resolve([])) }) });
      const tabs = screen.getByRole("navigation", { name: "Views" });
      const links = within(tabs).getAllByRole("link");
      expect(links.map((link) => link.textContent)).toEqual([
        "Calendar",
        "Bookings",
        "Housekeeping",
      ]);
      expect(links.map((link) => link.getAttribute("href"))).toEqual([
        "#/shortstays?tab=cal",
        "#/shortstays?tab=list",
        "#/shortstays?tab=clean",
      ]);
      expect(links[1]).toHaveAttribute("aria-current", "page");
      expect(links[0]).not.toHaveAttribute("aria-current");
      expect(screen.queryByRole("tab")).toBeNull();
      expect(await screen.findByText("No bookings yet.")).toBeInTheDocument();
    });
  });

  it("TEST-FE-2300 New booking: a two-month calendar, check-in then check-out, the nights shown", async () => {
    go("#/shortstays/new:u-503:2026-11-06");
    const api = fakeApi();
    show({ api });
    const dates = await screen.findByRole("group", {
      name: "Check-in and check-out",
    });
    // One night from the calendar square to start with.
    expect(
      within(dates).getByText("Fri 06/11/2026 to Sat 07/11/2026"),
    ).toBeInTheDocument();
    expect(within(dates).getByText("(1 night)")).toBeInTheDocument();
    // No month before this one; the next one moves both months on.
    expect(
      within(dates).getByRole("button", { name: "Previous month" }),
    ).toBeDisabled();
    fireEvent.click(within(dates).getByRole("button", { name: "Next month" }));
    expect(within(dates).getByText("January 2027")).toBeInTheDocument();
    expect(within(dates).queryByText("November 2026")).toBeNull();
    fireEvent.click(
      within(dates).getByRole("button", { name: "Previous month" }),
    );
    // A new stay: the check-in, then a day before it is a new check-in, not a check-out.
    fireEvent.click(
      within(dates).getByRole("button", { name: "Thu 12/11/2026" }),
    );
    fireEvent.click(
      within(dates).getByRole("button", { name: "Tue 10/11/2026" }),
    );
    expect(
      within(dates).getByRole("button", { name: "Tue 10/11/2026" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(dates).getByText("Now tap the check-out day."),
    ).toBeInTheDocument();
    // Booking now says the check-out day is missing.
    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    expect(
      (await screen.findAllByText("Tap the check-out day.")).length,
    ).toBeGreaterThan(0);
    // The arrow keys move from day to day; Enter on a day picks it.
    const tenth = within(dates).getByRole("button", { name: "Tue 10/11/2026" });
    tenth.focus();
    fireEvent.keyDown(tenth, { key: "ArrowDown" });
    expect(
      within(dates).getByRole("button", { name: "Tue 17/11/2026" }),
    ).toHaveFocus();
    fireEvent.click(
      within(dates).getByRole("button", { name: "Tue 17/11/2026" }),
    );
    await waitFor(() => {
      expect(api.price).toHaveBeenLastCalledWith(
        "p-1",
        "u-503",
        "2026-11-10",
        "2026-11-17",
      );
    });
    const box = screen.getByRole("button", { name: /^Check-in and check-out/ });
    expect(box).toHaveTextContent("Tue 10/11/2026–Tue 17/11/20267 nights");
    // The box opens the calendar again.
    fireEvent.click(box);
    expect(
      screen.getByRole("group", { name: "Check-in and check-out" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(
      screen.queryByRole("group", { name: "Check-in and check-out" }),
    ).toBeNull();
  });

  it("TEST-FE-2301 the booking page names the person on each History step and the Unit check", async () => {
    show({
      api: fakeApi({
        get: vi.fn(() =>
          Promise.resolve(
            checkedOut({
              room_check: { ...ROOM_DONE, done_by_name: "Sok Mony" },
              history: [
                ...BOOKING.history,
                {
                  kind: "REVIEW_ASKED",
                  occurred_at: "2026-11-05T02:00:00Z",
                  note: null,
                  by_name: null,
                  by_app: true,
                },
              ],
            }),
          ),
        ),
      }),
    });
    go("#/shortstays/st:b-1");
    expect(
      await screen.findByText(/^Unit checked by Sok Mony, /),
    ).toBeInTheDocument();
    const history = within(screen.getByRole("region", { name: "History" }));
    expect(history.getByText(/By Kompheak$/)).toBeInTheDocument();
    expect(history.getByText(/By the app, by itself$/)).toBeInTheDocument();
  });

  it("TEST-FE-2302 a Unit check with a problem found in the Staff bot says who found it", async () => {
    show({
      api: fakeApi({
        get: vi.fn(() =>
          Promise.resolve(
            checkedOut({
              room_check: {
                ...ROOM_DONE,
                status: "TO_DO",
                done_at: null,
                problem_found_by_name: "Chan Thida",
              },
            }),
          ),
        ),
      }),
      capabilities: new Set([...DESK, "short_stays.housekeeping"]),
    });
    go("#/shortstays/st:b-1");
    expect(
      await screen.findByText("Problem found by Chan Thida in the Staff bot."),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2303 a paid stay says Paid with its amount, not To pay", async () => {
    show({
      api: fakeApi({
        get: vi.fn(() =>
          Promise.resolve(
            checkedOut({
              room_check: ROOM_DONE,
              invoice: { ...INVOICE, status: "PAID" },
            }),
          ),
        ),
      }),
    });
    go("#/shortstays/st:b-1");
    expect(await screen.findByText("Paid $60.90")).toBeInTheDocument();
    expect(screen.queryByText("To pay $60.90")).toBeNull();
  });

  it("TEST-FE-2304 New booking takes a returning guest's thank-you off the total it shows", async () => {
    go("#/shortstays/new:u-503:2026-11-06");
    const guest = vi.fn(() =>
      Promise.resolve(guestHistory({ returning: true })),
    );
    show({ api: fakeApi({ guest }) });
    await screen.findByText("1 × night $26.00");
    expect(
      screen.getByText("Total to pay before check-in"),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Phone/), {
      target: { value: "010" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Choose" }));
    expect(
      await screen.findByText("Thank-you for a returning guest"),
    ).toBeInTheDocument();
    expect(screen.getByText("−$3.00")).toBeInTheDocument();
    expect(screen.getByText("Total after the thank-you")).toBeInTheDocument();
    expect(screen.getByText("$23.00")).toBeInTheDocument();
    // A booking-site guest pays the site's price: no thank-you.
    fireEvent.change(screen.getByLabelText(/^Booked by/), {
      target: { value: "BOOKING_SITE" },
    });
    expect(screen.queryByText("Total after the thank-you")).toBeNull();
    expect(
      screen.getByText("Total to pay before check-in"),
    ).toBeInTheDocument();
  });
});
