// The screens the check opens (UI v81). A screen is done only when it passes this check and
// its design-and-app sheet matches. The list grows one module per batch: the pilot (owner
// 08/11/2026) is Lease details and New Lease; then Home (with a Tasks card open) and the side
// menu (owner 08/11/2026 09:57: open, collapsed, and with its groups folded); then Payments
// (owner 12/11/2026 07:41): the list, Receive payment with a Customer chosen, and a Receipt.

export interface Screen {
  /** A short name for the report and the screenshot file. */
  name: string;
  /** The address after the sign-in. */
  hash: string;
  /** The recorded server answers (e2e/fixtures/<fixture>.har.json). */
  fixture: string;
  /** Text that shows once the screen has its data. */
  ready: string;
  /** What the device remembers before the screen opens (the menu's localStorage keys). */
  storage?: Readonly<Record<string, string>>;
  /** "menu": the ☰ button is pressed where it shows (phone, tablet), so the drawer is open. */
  open?: "menu";
  /** The moment the browser's clock shows, for a fixture made for one day. */
  clock?: string;
  /** "head": only the page-header check runs (one header, one <h1>, nothing above it). For a
   *  page with no fixture of its own, drawn with the recorded answers of another module. */
  only?: "head";
}

/** Every menu group folded (the keys of AppShell's chetana-navgrp). */
const ALL_GROUPS_FOLDED = JSON.stringify({
  operations: true,
  leasing: true,
  property: true,
  administration: true,
});

export const SCREENS: readonly Screen[] = [
  {
    name: "home",
    hash: "#/home",
    fixture: "home",
    ready: "Next: in",
  },
  {
    name: "home-tasks",
    hash: "#/home?tasks=later",
    fixture: "home",
    ready: "Next: in",
  },
  // The side menu: on a desktop beside Home; on a phone or tablet the drawer behind ☰.
  {
    name: "menu-open",
    hash: "#/home",
    fixture: "home",
    ready: "Next: in",
    open: "menu",
  },
  // "Collapse menu" (icons only) exists on wide screens only; the drawer ignores it.
  {
    name: "menu-collapsed",
    hash: "#/home",
    fixture: "home",
    ready: "Next: in",
    storage: { "chetana-rail": "1" },
    open: "menu",
  },
  {
    name: "menu-folded",
    hash: "#/home",
    fixture: "home",
    ready: "Next: in",
    storage: { "chetana-navgrp": ALL_GROUPS_FOLDED },
    open: "menu",
  },
  {
    name: "lease-details",
    hash: "#/leases/7510dfbf-1307-4e67-a858-88ea6fe623fa",
    fixture: "pilot",
    ready: "Lease · U206L0022",
  },
  {
    name: "new-lease",
    hash: "#/leases/new",
    fixture: "pilot",
    ready: "What will be billed",
  },
  // Module batch 2, Payments. The list of the month.
  {
    name: "payments",
    hash: "#/payments",
    fixture: "payments",
    ready: "RCP260018",
  },
  // Receive payment for one Customer: the Customer card and the riel rate card beside the form.
  {
    name: "receive-payment",
    hash: "#/payments/receive%3A194daec5-9868-44b6-9294-cc440c986c52",
    fixture: "payments",
    ready: "Unpaid Invoices",
  },
  // One Receipt: the sheet, with "Paid for", the Customer card and "Reprints" beside it.
  {
    name: "receipt",
    hash: "#/payments/receipt%3A154f56c5-df30-4dda-9c77-b3684b4c8cb9",
    fixture: "payments",
    ready: "Unpaid Invoices",
  },
  // Module batch 3, Invoices. The list of the month.
  {
    name: "invoices",
    hash: "#/invoices",
    fixture: "invoices",
    ready: "INV260015",
  },
  // One Invoice: the head with Back, the sheet, and the shared Customer card beside it.
  {
    name: "invoice",
    hash: "#/invoices/inv%3Aa546c656-1297-480b-9aad-bfd7b69bb39f",
    fixture: "invoices",
    ready: "All Invoices for",
  },
  // New Quotation: the shared page head with Back.
  {
    name: "new-quotation",
    hash: "#/quotations/new",
    fixture: "invoices",
    ready: "New Quotation",
  },
  // Module batch 4, Utilities. The readings list (before the reading day) with Import in the head.
  // The reading day is the 24th, so the clock stays before it; from the 24th the list opens.
  {
    name: "utilities",
    hash: "#/utilities",
    fixture: "utilities",
    ready: "Until then, this list shows the last readings",
    clock: "2026-11-13T03:00:00Z",
  },
  // T141: the same page on the reading day: the box "Day of the reading" above the count, and
  // the open list to type the readings.
  {
    name: "utilities-reading-day",
    hash: "#/utilities",
    fixture: "utilities",
    ready: "Day of the reading",
    clock: "2026-11-24T03:00:00Z",
  },
  // The Meters tab: Add meter in the head with "Manager only" beside it.
  {
    name: "meters",
    hash: "#/utilities/meters",
    fixture: "utilities",
    ready: "Electricity meters",
  },
  // One meter: Report broken and Replace meter, each with "Manager only" beside it.
  {
    name: "meter",
    hash: "#/utilities/meter%3A6319db9a-6b85-416e-8491-752ef8af91c4",
    fixture: "utilities",
    ready: "Replace meter",
  },
  // Approvals (round 15, 13/11/2026): one Refund of Customer Credit waits, with Review.
  {
    name: "approvals",
    hash: "#/approvals",
    fixture: "approvals",
    ready: "Mao Sophea",
  },
  // Reservations (module batch 6, 14/11/2026): the tab row is the head; on a phone each
  // Reservation is a card. Then one cancelled Reservation's page: one head, History with names.
  {
    name: "reservations",
    hash: "#/reservations",
    fixture: "reservations",
    ready: "U407",
    clock: "2026-11-13T19:30:00Z",
  },
  {
    name: "reservation",
    hash: "#/reservations/add41500-adb9-47e3-ba99-db0edb642e80",
    fixture: "reservations",
    ready: "By Kongkear",
    clock: "2026-11-13T19:30:00Z",
  },
  // Leasing batch (owner 13/11/2026, design FINAL): the Short stays Calendar as a booking chart
  // with the quick numbers and the Today panel. Made-up guests for 13/11/2026
  // (e2e/fixtures/shortstays.har.json).
  {
    name: "shortstays-calendar",
    hash: "#/shortstays",
    fixture: "shortstays",
    ready: "Chan Sophea",
    clock: "2026-11-13T03:00:00Z",
  },
  // Owner 13/11/2026: the Bookings list (search, cards on a phone) and Housekeeping (short rows,
  // late first, done and skipped folded), same made-up guests.
  {
    name: "shortstays-bookings",
    hash: "#/shortstays?tab=list",
    fixture: "shortstays",
    ready: "Ouk Sreyneang",
    clock: "2026-11-13T03:00:00Z",
  },
  // DL-388 (T09b): the same list opened from Home's Check in today, with one more button in the
  // status row; two of the made-up guests arrive on 13/11/2026.
  {
    name: "shortstays-arriving",
    hash: "#/shortstays?show=arriving&tab=list",
    fixture: "shortstays",
    ready: "Arriving today 2",
    clock: "2026-11-13T03:00:00Z",
  },
  {
    name: "shortstays-housekeeping",
    hash: "#/shortstays?tab=clean",
    fixture: "shortstays",
    ready: "Finished (2)",
    clock: "2026-11-13T03:00:00Z",
  },
  // Owner 16/11/2026: New booking picks check-in and check-out on two months side by side (the
  // calendar is open at first), and the booking page names the person on each step.
  {
    name: "shortstays-new",
    hash: "#/shortstays/new:u0000000-0000-4000-8000-000000000103:2026-11-17",
    fixture: "shortstays",
    ready: "(1 night)",
    clock: "2026-11-13T03:00:00Z",
  },
  {
    name: "shortstays-booking",
    hash: "#/shortstays/st:b0000000-0000-4000-8000-000000000006",
    fixture: "shortstays",
    ready: "ST260006",
    clock: "2026-11-13T03:00:00Z",
  },
  // Owner 14/11/2026 01:43: "check Viewing request". Made-up people (e2e/fixtures/viewing.har.json).
  {
    name: "viewing-requests",
    hash: "#/visitreqs",
    fixture: "viewing",
    ready: "VR260003",
    clock: "2026-11-13T03:00:00Z",
  },
  // DL-238 (owner 14/11/2026 "Yes, build all four"): Notices › Short-stay guest notices. Made-up
  // guests (e2e/fixtures/guestnotices.har.json).
  {
    name: "guest-notices",
    hash: "#/letters/short-stays",
    fixture: "guestnotices",
    ready: "Late check-out notice",
    clock: "2026-11-13T03:00:00Z",
  },
  // Ledger design (DL-341, owner 04/12/2026): the Ledger pages on made-up data for a busy, open
  // September 2027 (e2e/fixtures/ledger.har.json, made by e2e/make_ledger_fixture.py; the data
  // has every Ledger page). Since Ledger design 2 (DL-342) all 12 Ledger pages are here; since
  // Ledger design 3 (DL-343) the list of reports, each report and the Books reconciliation too;
  // since Ledger design 5 (DL-345) the Ledger Overview.
  ...(
    [
      [
        "ledger-overview",
        "#/loverview",
        "Phnom Penh Water Supply · added by Chan Dara",
      ],
      ["ledger-expense-requests", "#/exreqs", "Open requests and advances"],
      ["ledger-journal", "#/journal", "JE270921"],
      [
        "ledger-statements",
        "#/statements",
        "Everything owned and owed on one day",
      ],
      [
        "ledger-profit-and-loss",
        "#/statements?show=profit-and-loss",
        "Margin: water (4040 less 6020)",
      ],
      [
        "ledger-balance-sheet",
        "#/statements?show=balance-sheet",
        "Assets within 12 months",
      ],
      ["ledger-cash-flow", "#/statements?show=cash-flow", "Cash at start"],
      [
        "ledger-trial-balance",
        "#/statements?show=trial-balance",
        "Furniture and appliances in Units",
      ],
      [
        "ledger-customer-aging",
        "#/statements?show=customer-aging",
        "Chhay Sophea",
      ],
      [
        "ledger-bills-aging",
        "#/statements?show=bills-aging",
        "Mekong Water Pumps",
      ],
      [
        "ledger-budget-vs-actual",
        "#/statements?show=budget",
        "Budget year to date",
      ],
      ["ledger-books-rec", "#/booksrec", "Every entry is balanced"],
      ["ledger-budget", "#/budget", "Prepared by Chan Dara"],
      ["ledger-books-check", "#/bookscheck", "Night check"],
      ["ledger-expenses", "#/expenses", "EX270118"],
      ["ledger-bills", "#/bills", "SB270043"],
      ["ledger-needs-check", "#/needscheck", "PY270413"],
      ["ledger-chart", "#/chart", "Cash on hand (USD)"],
      // Ledger design 6 (DL-346): Opening balances is its own tab under Accounting.
      ["ledger-opening", "#/lopening", "Security Deposits held for 21 Leases"],
      ["ledger-fixed-assets", "#/fassets", "FA270005"],
      ["ledger-bank-cash", "#/bankcash", "Riel held"],
      ["ledger-month-end", "#/lclose", "Close September 2027"],
    ] as const
  ).map(([name, hash, ready]) => ({
    name,
    hash,
    fixture: "ledger",
    ready,
    clock: "2027-09-24T02:15:00Z",
  })),
  // HR design (DL-359, owner 04/12/2026): the Human resources pages on made-up staff for Friday
  // 4 December 2026, 09:15 (e2e/fixtures/hr.har.json, made by e2e/make_hr_fixture.ts):
  // the HR overview (DL-355), Employees, one employee's page and three of its tabs (DL-360),
  // Salary loans, Payroll and one month of it, and Attendance's daily sheet, weekly plan, month,
  // overtime and QR places.
  ...(
    [
      ["hr-overview", "#/hroverview", "Open today's sheet"],
      ["hr-employees", "#/employees", "Sreymom"],
      [
        "hr-employee",
        "#/employees/00000000-0000-4000-8000-650000000002",
        "Sok Chenda",
      ],
      // HR design 4 (DL-360): the employee page's Job and pay, Attendance and Loans and
      // payslips tabs.
      [
        "hr-employee-job",
        "#/employees/00000000-0000-4000-8000-650000000002?tab=job",
        "Second contract, 2 years",
      ],
      [
        "hr-employee-attendance",
        "#/employees/00000000-0000-4000-8000-650000000002?tab=att",
        "November 2026",
      ],
      [
        "hr-employee-loans",
        "#/employees/00000000-0000-4000-8000-650000000002?tab=loans",
        "PAY260010",
      ],
      ["hr-loans", "#/loans", "Motorbike repair"],
      ["hr-payroll", "#/payroll", "PAY260011"],
      [
        "hr-payroll-month",
        "#/payroll/00000000-0000-4000-8000-6d0000000011",
        "Mao Sokha",
      ],
      ["hr-attendance", "#/attendance", "Keo Sophea"],
      ["hr-attendance-week", "#/attendance?show=week", "Lim Sreypov"],
      ["hr-attendance-month", "#/attendance?show=month", "Nget Sreyleak"],
      ["hr-attendance-overtime", "#/attendance?show=ot", "OT260035"],
      ["hr-attendance-places", "#/attendance?show=places", "Gate"],
    ] as const
  ).map(([name, hash, ready]) => ({
    name,
    hash,
    fixture: "hr",
    ready,
    clock: "2026-12-04T02:15:00Z",
  })),
  // Administration review (owner 13/11/2026 "All"): the tab row is the head, tables are cards
  // on a phone, the Telegram paper-copy lists show 5 rows, Users and access › History lists the
  // access changes. Made-up data from the cloud review app (e2e/fixtures/administration.har.json).
  {
    name: "audit-log",
    hash: "#/history",
    fixture: "administration",
    ready: "Payment allocation posted",
  },
  // Telegram › Linked tenants is not in the list yet: it stacks several lists (Linked now,
  // Invoices, Receipts), which the two-tables rule refuses; splitting it is the owner's call.
  {
    name: "telegram-health",
    hash: "#/tghealth",
    fixture: "administration",
    ready: "Messages not sent yet",
  },
  {
    name: "access-users",
    hash: "#/access",
    fixture: "administration",
    ready: "Chea Sreyneang",
  },
  {
    name: "access-history",
    hash: "#/access?tab=history",
    fixture: "administration",
    ready: "One-time password given",
  },
  {
    name: "settings-business",
    hash: "#/settings/business",
    fixture: "administration",
    ready: "Payment Methods",
  },
  // AI Manager upgrade step 6 (DL-291, mock-up phase 4): the AI office page with today's
  // suggestions, and New task open on the Tasks list. Made-up staff and Units
  // (e2e/fixtures/aioffice.har.json). No clock: the page's day comes from the recorded answer.
  {
    name: "ai-office",
    hash: "#/aioffice",
    fixture: "aioffice",
    ready: "U112: no water, urgent, nobody on it",
  },
  {
    name: "ai-office-new-task",
    hash: "#/aioffice?new=task",
    fixture: "aioffice",
    ready: "Oil the gate lock",
  },
  // All reports in one place (DL-292): the Reports list of the same day, from made-up reports.
  {
    name: "ai-office-reports",
    hash: "#/aioffice?list=reports",
    fixture: "aioffice",
    ready: "Day review, Sunday 29 Nov",
  },
  // AI staff design (DL-366, owner 04/12/2026): the four AI history pages, the AI settings and
  // the AI office in Khmer, from made-up answers of the same day (e2e/make_ai_fixture.mjs writes
  // e2e/fixtures/aistaff.har.json from the AI office answers). DL-367: each history page is the
  // Chats (or Work log) tab of the AI's own page, the settings are its Settings tab, and the
  // AI Manager's Today tab is checked too. DL-368: the Today tabs of the Tenant helper and the
  // Accountant AI, and the AI Manager's in Khmer.
  {
    name: "ai-manager-history",
    hash: "#/aihistory?tab=chats",
    fixture: "aistaff",
    ready: "Who has not paid?",
  },
  {
    name: "tenant-helper-history",
    hash: "#/helperhistory?tab=chats",
    fixture: "aistaff",
    ready: "How much do I owe?",
  },
  {
    name: "front-desk-history",
    hash: "#/deskhistory?tab=chats",
    fixture: "aistaff",
    ready: "Ana Lopez",
  },
  {
    name: "accountant-history",
    hash: "#/accountanthistory?tab=chats",
    fixture: "aistaff",
    ready: "Sok Heng Hardware",
  },
  {
    name: "settings-ai-staff",
    hash: "#/helperhistory?tab=settings",
    fixture: "aistaff",
    ready: "AI answers per tenant per day",
  },
  // DL-370: the settings in short sections, each with its own Save bar: the AI Manager's (the
  // longest) and the Front desk AI's (with the office days and the photos).
  {
    name: "settings-ai-manager",
    hash: "#/aihistory?tab=settings",
    fixture: "aistaff",
    ready: "Reports and warnings",
  },
  {
    name: "settings-front-desk",
    hash: "#/deskhistory?tab=settings",
    fixture: "aistaff",
    ready: "Memory and keeping",
  },
  {
    name: "ai-manager-today",
    hash: "#/aihistory",
    fixture: "aistaff",
    ready: "Day review, Sunday 29 Nov",
  },
  {
    name: "ai-manager-today-khmer",
    hash: "#/aihistory",
    fixture: "aistaff",
    ready: "ការពិនិត្យថ្ងៃ អាទិត្យ 29 វិច្ឆិកា",
    storage: { "chetana.language": "km" },
  },
  {
    name: "tenant-helper-today",
    hash: "#/helperhistory",
    fixture: "aistaff",
    ready: "Asks to keep an e-bike in the room and charge it there",
  },
  {
    name: "accountant-today",
    hash: "#/accountanthistory",
    fixture: "aistaff",
    ready: "Read 8 fields from a Sok Heng Hardware bill",
  },
  {
    name: "ai-office-khmer",
    hash: "#/aioffice",
    fixture: "aistaff",
    ready: "U112៖",
    storage: { "chetana.language": "km" },
  },
  // One page header (DL-389): pages with no fixture of their own, drawn with the recorded
  // answers of another module, for the page-header check only. Units and Move-outs draw with
  // a load warning, which sits under the header.
  {
    name: "quotations",
    hash: "#/quotations",
    fixture: "invoices",
    ready: "No Quotations here.",
    only: "head",
  },
  {
    name: "leases",
    hash: "#/leases",
    fixture: "invoices",
    ready: "U302L0004",
    only: "head",
  },
  {
    name: "move-outs",
    hash: "#/moveout",
    fixture: "invoices",
    ready: "Record the hand-back",
    only: "head",
  },
  {
    name: "customers",
    hash: "#/customers",
    fixture: "invoices",
    ready: "Chan Sreypov",
    only: "head",
  },
  {
    name: "units",
    hash: "#/units",
    fixture: "administration",
    ready: "23 Units at",
    only: "head",
  },
  {
    name: "products",
    hash: "#/products",
    fixture: "home",
    ready: "LED bulb 9W",
    only: "head",
  },
  {
    name: "reports",
    hash: "#/reports",
    fixture: "administration",
    ready: "Totals by Unit and month",
    only: "head",
  },
  {
    name: "telegram-linked",
    hash: "#/tglinks",
    fixture: "administration",
    ready: "No tenant is linked yet.",
    only: "head",
  },
  {
    name: "telegram-sent",
    hash: "#/tgsent",
    fixture: "administration",
    ready: "INV260018",
    only: "head",
  },
  {
    name: "my-account",
    hash: "#/account",
    fixture: "administration",
    ready: "Current session",
    only: "head",
  },
  {
    name: "history",
    hash: "#/history",
    fixture: "administration",
    ready: "What happened",
    only: "head",
  },
];

/**
 * The sizes of the owner's rule (width × height): the five of UI v81, then (owner 17/11/2026)
 * an iPad on its side, a 27-inch monitor and a super-wide monitor.
 */
export const SIZES: readonly (readonly [number, number])[] = [
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
  [5120, 1440],
];
