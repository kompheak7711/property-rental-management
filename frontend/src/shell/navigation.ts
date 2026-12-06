// V1-058 R1: the menu of the signed-in app (DESIGN.md 0.29 "Menu, top bar and search").
// The groups and their order live only here, so a new menu order is a one-place change.

import type { Language } from "../signInText";

export type PageId =
  | "home"
  | "payments"
  | "invoices"
  | "quotations"
  | "utilities"
  | "approvals"
  | "units"
  | "parking"
  | "inspections"
  | "problems"
  | "products"
  | "stock"
  | "locations"
  | "customers"
  | "reservations"
  | "visitreqs"
  | "shortstays"
  | "leases"
  | "letters"
  | "moveout"
  | "reports"
  | "history"
  | "aioffice"
  | "aihistory"
  | "helperhistory"
  | "deskhistory"
  | "accountanthistory"
  | "settings"
  | "access"
  // Ledger design 5 (DL-345): the Ledger Overview, the first Ledger item.
  | "loverview"
  | "exreqs"
  | "expenses"
  | "bills"
  | "journal"
  | "needscheck"
  | "chart"
  // Ledger design 6 (DL-346): Opening balances is its own tab (it was "#/chart/opening").
  | "lopening"
  | "statements"
  | "budget"
  | "fassets"
  | "bankcash"
  | "lclose"
  | "bookscheck"
  // Ledger design 3 (DL-343): the Books reconciliation, moved from the Financial reports.
  | "booksrec"
  // HR design 3 (DL-355): the HR overview, the first Human resources item.
  | "hroverview"
  | "employees"
  | "loans"
  | "payroll"
  | "attendance"
  | "tglinks"
  | "tgsent"
  | "tgcontact"
  | "tgfaq"
  | "tgnotices"
  | "tghealth"
  | "account";

export type IconName =
  | "home"
  | "payments"
  | "invoice"
  | "meter"
  | "check"
  | "units"
  | "car"
  | "box"
  | "wrench"
  | "customers"
  | "calendar"
  | "lease"
  | "list"
  | "moveout"
  | "reports"
  | "history"
  | "staff"
  | "settings"
  | "send"
  | "clip"
  | "bot";

export interface MenuItem {
  /** The page the menu link opens; with tabs, the first tab. */
  page: PageId;
  icon: IconName;
  /** The name in the menu, when it differs from the page name. */
  label?: readonly [string, string];
  /** Pages shown as tabs under one menu item (owner, 24/10/2026). */
  tabs?: readonly PageId[];
  /** Owner 16/11/2026 (Ledger, 11 tabs -> 5): the tabs are these groups of pages; a switch
   *  under the tab row picks the page inside the open group. */
  groups?: readonly TabGroup[];
}

export interface TabGroup {
  id: string;
  label: readonly [string, string];
  /** The group's pages, in switch order; `tabs` above lists the same pages. */
  pages: readonly PageId[];
}

/** A tab group the person may see, with only the pages they may open. */
export interface AllowedGroup {
  id: string;
  label: string;
  pages: PageId[];
}

export interface MenuGroup {
  /** No label for the group that holds only Home. */
  label: readonly [string, string] | null;
  items: readonly MenuItem[];
}

// The menu the owner approved on 24/10/2026 (UX Design thread): Home, Daily work, Tenants,
// Building, Office. V1.1 pages (Visit requests, Birthdays, Unit care) are added after V1.
// Khmer names marked "new" are not in the mock-up yet and need the native check.
export const MENU: readonly MenuGroup[] = [
  { label: null, items: [{ page: "home", icon: "home" }] },
  {
    label: ["Operations", "ប្រតិបត្តិការ"],
    items: [
      { page: "payments", icon: "payments" },
      // V1.1 part 6 (DL-123): Quotations is a tab of Invoices.
      { page: "invoices", icon: "invoice", tabs: ["invoices", "quotations"] },
      { page: "utilities", icon: "meter" },
      { page: "approvals", icon: "check" },
    ],
  },
  {
    // UI v81 (02/11 wording review): Tenants → Leasing.
    label: ["Leasing", "ការជួល"],
    // Leasing batch (owner 13/11/2026): Viewing requests; Long stays (Reservations, Leases,
    // Move-outs); Short stays with its in-page tabs as sub-items; Notices for every stay;
    // Customers.
    items: [
      // Telegram bots step 3a (DL-171): Visit requests from the Customer bot.
      { page: "visitreqs", icon: "calendar" },
      {
        page: "reservations",
        icon: "lease",
        // new: the Khmer word needs the native check.
        label: ["Long stays", "ការស្នាក់នៅយូរ"],
        tabs: ["reservations", "leases", "moveout"],
      },
      // Daily and weekly rent (phase 6 step 2): its tabs are sub-items (PAGE_SUB_TABS).
      { page: "shortstays", icon: "calendar" },
      { page: "letters", icon: "list" },
      { page: "customers", icon: "customers" },
    ],
  },
  {
    // UI v81: Building → Property.
    label: ["Property", "អចលនទ្រព្យ"],
    // UI v81 round 2 (owner 07/11/2026): the design's order, Inspections after Units.
    items: [
      { page: "units", icon: "units" },
      // DL-253 (parking step 2): parking spaces, after Units.
      { page: "parking", icon: "car" },
      { page: "inspections", icon: "clip" },
      // V1.1 part 7 (DL-124): one list for Unit and Building problems.
      { page: "problems", icon: "wrench" },
      // V1.1 part 4 (DL-121): Building › Products with its three tabs.
      {
        page: "products",
        icon: "box",
        tabs: ["products", "stock", "locations"],
      },
    ],
  },
  {
    // Owner 28/11/2026: the Ledger is its own section; its five tab groups (owner 16/11/2026)
    // are now its menu items. "Reports" here is "Financial reports", so it is not mixed up
    // with Administration › Reports. Every role sees Expense requests; the rest need ledger.read.
    // The Khmer words are new and need the native check.
    label: ["Ledger", "សៀវភៅបញ្ជី"],
    items: [
      // Ledger design 5 (DL-345, mock-up of 04/12/2026): the Overview opens the Ledger, as in
      // Xero, QuickBooks and Zoho Books: where the money is and what needs you today.
      {
        page: "loverview",
        icon: "meter",
        label: ["Overview", "ទិដ្ឋភាពទូទៅ"],
      },
      // Ledger design 6 (DL-346, mock-up of 04/12/2026): the items follow the jobs of the day,
      // as in Xero, QuickBooks and Zoho Books: money in and out, reports, the month end, and
      // the accounting records last. Staff see only Money in and out with Expense requests.
      // The Khmer words of the new items need the native check.
      {
        page: "bankcash",
        icon: "payments",
        label: ["Money in and out", "ប្រាក់ចូល និងប្រាក់ចេញ"],
        tabs: ["bankcash", "exreqs", "expenses", "bills"],
      },
      {
        page: "statements",
        icon: "reports",
        // App test 06/12/2026 bug 2 (DL-382): the group is "របាយការណ៍" so its first tab,
        // "Financial statements" (របាយការណ៍ហិរញ្ញវត្ថុ), does not repeat it.
        label: ["Financial reports", "របាយការណ៍"],
        tabs: ["statements", "budget"],
      },
      {
        page: "lclose",
        icon: "check",
        label: ["Month end", "ចុងខែ"],
        // Accountant AI step 4 (DL-282): the Books check sits with the month close.
        // Ledger design 3 (DL-343): the Books reconciliation sits with the month close too.
        // Ledger design 6 (DL-346): the Needs check is fixed before a month is closed.
        tabs: ["lclose", "needscheck", "bookscheck", "booksrec"],
      },
      {
        page: "journal",
        icon: "list",
        label: ["Accounting", "គណនេយ្យ"],
        tabs: ["journal", "chart", "fassets", "lopening"],
      },
    ],
  },
  {
    // Owner 28/11/2026: Human resources is its own section ("Staff" at first, renamed by the
    // owner the same day); its four tabs (HRIS phase 6) are its items.
    label: ["Human resources", "ធនធានមនុស្ស"],
    items: [
      // HR design 3 (DL-355, picture approved 04/12/2026): the HR overview opens Human
      // resources: what needs you today, who is at work, pay and what is coming up.
      { page: "hroverview", icon: "meter" },
      { page: "employees", icon: "staff" },
      { page: "loans", icon: "payments" },
      { page: "payroll", icon: "list" },
      { page: "attendance", icon: "calendar" },
    ],
  },
  {
    // Owner 28/11/2026: the four AI staff histories in one section, named "AI staff" (the
    // owner's own name for them). Telegram stays in Administration: it is how the office talks
    // to people, with or without AI. The Khmer words are new and need the native check.
    // Owner 28/11/2026: AI staff get their own robot icon; the paper plane stays Telegram's.
    label: ["AI staff", "បុគ្គលិក AI"],
    items: [
      // AI Manager upgrade step 6 (DL-291, mock-up phase 4): the AI office, the first item,
      // for the Owner and the Manager.
      { page: "aioffice", icon: "bot" },
      // AI Manager step 3 (DL-263, mock-up phase 4): Owner only, read only.
      {
        page: "aihistory",
        icon: "bot",
        label: ["AI Manager", "អ្នកគ្រប់គ្រង AI"],
      },
      // Tenant helper step 6 (DL-274, mock-up phase 4): Owner and Manager, read only.
      {
        page: "helperhistory",
        icon: "bot",
        label: ["Tenant helper", "ជំនួយការ AI អ្នកជួល"],
      },
      // Front desk AI step 6 (DL-280, mock-up phase 4): Owner and Manager, read only.
      {
        page: "deskhistory",
        icon: "bot",
        label: ["Front desk AI", "AI ផ្នែកទទួលភ្ញៀវ"],
      },
      // Accountant AI step 6 (DL-281, mock-up phase 4): Owner only, read only.
      {
        page: "accountanthistory",
        icon: "bot",
        label: ["Accountant AI", "AI គណនេយ្យករ"],
      },
    ],
  },
  {
    label: ["Administration", "រដ្ឋបាល"],
    items: [
      { page: "reports", icon: "reports" },
      { page: "history", icon: "history" },
      // Telegram bots step 2c (DL-128, mock-up round 29): Office › Telegram, with Contact office
      // and FAQ from step 2d part 2 (DL-170), in the mock-up's tab order.
      {
        page: "tglinks",
        icon: "send",
        label: ["Telegram", "តេឡេក្រាម"],
        // Owner 17/11/2026: what was sent sits on its own tab, after Linked tenants.
        tabs: [
          "tglinks",
          "tgsent",
          "tgcontact",
          "tgfaq",
          "tgnotices",
          "tghealth",
        ],
      },
      // UI v81 (B4): Users and access is its own menu item, moved out of Settings.
      { page: "access", icon: "customers" },
      { page: "settings", icon: "settings" },
    ],
  },
];

// Page names in English and Khmer, from the mock-up (i18n.js, i18n10.js). Khmer needs the
// native check before the app is used.
const PAGE_NAMES: Record<PageId, readonly [string, string]> = {
  home: ["Home", "ទំព័រដើម"],
  payments: ["Payments", "ការបង់ប្រាក់"],
  invoices: ["Invoices", "វិក្កយបត្រ"],
  quotations: ["Quotations", "សម្រង់តម្លៃ"],
  utilities: ["Utilities", "ទឹកភ្លើង"],
  approvals: ["Approvals", "ការអនុម័ត"],
  units: ["Units", "បន្ទប់"],
  // DL-253; Khmer new, needs the native check.
  parking: ["Parking", "ចំណត"],
  // UI v81 round 2 (design v81 menu); the Khmer word is new and needs the native check.
  inspections: ["Inspections", "ការត្រួតពិនិត្យ"],
  problems: ["Problem reports", "របាយការណ៍បញ្ហា"],
  // new
  products: ["Products", "ផលិតផល"],
  // new
  stock: ["Stock movements", "ចលនាស្តុក"],
  // new
  locations: ["Storage locations", "ទីតាំងស្តុក"],
  customers: ["Customers", "អតិថិជន"],
  reservations: ["Reservations", "ការកក់ទុក"],
  visitreqs: ["Viewing requests", "សំណើមើលបន្ទប់"],
  // new
  shortstays: ["Short stays", "ការស្នាក់នៅខ្លី"],
  leases: ["Leases", "កិច្ចសន្យាជួល"],
  letters: ["Notices", "សេចក្ដីជូនដំណឹង"],
  moveout: ["Move-outs", "ការចាកចេញ"],
  reports: ["Reports", "របាយការណ៍"],
  history: ["Audit log", "កំណត់ហេតុសវនកម្ម"],
  // new (AI Manager upgrade step 6, DL-291); Khmer needs the native check.
  aioffice: ["AI team", "ក្រុម AI"],
  // AI staff design PR 3 (DL-367): each history page is now the AI's own page (Today, Chats or
  // Work log, Settings), named after the AI as in the menu.
  aihistory: ["AI Manager", "អ្នកគ្រប់គ្រង AI"],
  helperhistory: ["Tenant helper", "ជំនួយការ AI អ្នកជួល"],
  deskhistory: ["Front desk AI", "AI ផ្នែកទទួលភ្ញៀវ"],
  accountanthistory: ["Accountant AI", "AI គណនេយ្យករ"],
  settings: ["Settings", "ការកំណត់"],
  // new
  access: ["Users and access", "អ្នកប្រើ និងសិទ្ធិ"],
  // Ledger design 5 (DL-345); Khmer needs the native check.
  loverview: ["Ledger overview", "ទិដ្ឋភាពទូទៅសៀវភៅបញ្ជី"],
  exreqs: ["Expense requests", "សំណើចំណាយ"],
  expenses: ["Expenses", "ចំណាយ"],
  bills: ["Supplier bills", "វិក្កយបត្រអ្នកផ្គត់ផ្គង់"],
  journal: ["Journal entries", "ធាតុទិនានុប្បវត្តិ"],
  needscheck: ["Needs check", "ត្រូវពិនិត្យ"],
  chart: ["Chart of accounts", "តារាងគណនី"],
  // Ledger design 6 (DL-346).
  lopening: ["Opening balances", "សមតុល្យដើម"],
  statements: ["Financial statements", "របាយការណ៍ហិរញ្ញវត្ថុ"],
  // Owner 23/11/2026: Khmer "គម្រោងថវិកា" (budget plan).
  budget: ["Budget", "គម្រោងថវិកា"],
  fassets: ["Fixed assets", "ទ្រព្យសកម្មរយៈពេលវែង"],
  bankcash: ["Bank and cash", "ធនាគារ និងសាច់ប្រាក់"],
  lclose: ["Month-end close", "ការបិទចុងខែ"],
  // new (Accountant AI step 4, DL-282); Khmer needs the native check.
  bookscheck: ["Books check", "ពិនិត្យសៀវភៅបញ្ជី"],
  booksrec: ["Books reconciliation", "ការត្រួតពិនិត្យសៀវភៅ"],
  // HR design 3 (DL-355); Khmer new, needs the native check.
  hroverview: ["HR overview", "ទិដ្ឋភាពទូទៅធនធានមនុស្ស"],
  employees: ["Employees", "បុគ្គលិក"],
  loans: ["Salary loans", "ប្រាក់កម្ចីប្រាក់ខែ"],
  payroll: ["Payroll", "បញ្ជីប្រាក់ខែ"],
  attendance: ["Attendance", "វត្តមាន"],
  tglinks: ["Linked tenants", "អ្នកជួលដែលបានភ្ជាប់"],
  // Owner 17/11/2026; Khmer new, needs the native check.
  tgsent: ["Sent on Telegram", "បានផ្ញើតាមតេឡេក្រាម"],
  tgcontact: ["Contact office", "ទាក់ទងការិយាល័យ"],
  tgfaq: ["FAQ", "សំណួរញឹកញាប់"],
  // DL-216; Khmer new.
  // Telegram review fix 8 (owner 17/11/2026): not "Notices", the unpaid-Rent notices page of
  // Leasing. Khmer new, needs the native check.
  tgnotices: ["Office news", "ព័ត៌មានការិយាល័យ"],
  tghealth: ["Telegram health", "ស្ថានភាពតេឡេក្រាម"],
  // new
  account: ["My account", "គណនីរបស់ខ្ញុំ"],
};

// V1-058 R1b (UI-008, owner 24/10/2026): a menu item shows only to a person who holds one of
// these capabilities; null means everyone who is signed in. Display only: every route still
// checks the capability on the server. Decided by Claude under the owner's 2026-10-23 22:30
// rule, except Waiting for approval and Settings, which follow the owner's words.
const PAGE_NEEDS: Record<PageId, readonly string[] | null> = {
  home: null,
  payments: [
    "payments.read",
    "payments.record",
    "receipts.read",
    "credits.read",
    "refunds.read",
  ],
  invoices: ["invoices.read"],
  // V1.1 part 6 (DL-123).
  quotations: ["quotations.read"],
  utilities: ["utility.read"],
  approvals: ["financial.approve"],
  units: ["units.read"],
  // DL-253: the parking spaces read with units.read.
  parking: ["units.read"],
  // UI v81 round 2: Inspections belong to the Units (Joint Inspections at move-in and move-out,
  // Unit Checks during a Lease), so whoever reads Units sees the page.
  inspections: ["units.read"],
  // V1.1 part 7 (DL-124).
  problems: ["problem_reports.read"],
  // V1.1 part 4 (DL-121): every Products tab reads with products.read.
  products: ["products.read"],
  stock: ["products.read"],
  locations: ["products.read"],
  customers: ["customers.read"],
  reservations: ["reservations.read"],
  // Telegram bots step 3a (DL-171): the Owner, the Manager and Staff.
  visitreqs: ["visit_requests.read"],
  // Daily and weekly rent: the calendar and bookings read with short_stays.read.
  shortstays: ["short_stays.read"],
  leases: ["leases.read"],
  letters: ["rent_nonpayment.read", "leases.warn", "short_stays.read"],
  moveout: ["deposits.read", "final_settlements.prepare", "leases.move_out"],
  // V1-060 B6: anyone who may read one report (frontend/src/reports/reportsData.ts REPORTS;
  // Unit occupancy also needs leases.read).
  reports: ["reports.read", "utility.read", "leases.read", "audit.view"],
  history: ["audit.view"],
  // AI Manager upgrade step 6 (DL-291): the right "AI office", Owner and Manager.
  aioffice: ["ai_office.view"],
  // AI Manager step 3 (DL-263): the Owner only.
  aihistory: ["ai_manager.manage"],
  // Tenant helper step 6 (DL-274): the Owner and the Manager. DL-367: the page also holds the
  // Owner's Settings tab, so the settings right opens it too.
  helperhistory: ["tenant_helper.history", "tenant_helper.manage"],
  // Front desk AI step 6 (DL-280): the Owner and the Manager; DL-367 as the Tenant helper.
  deskhistory: ["front_desk_ai.history", "front_desk_ai.manage"],
  // Accountant AI step 6 (DL-281): the Owner only.
  accountanthistory: ["accountant_ai.manage"],
  // V1-058 R7b: System health is a Settings tab for operations.status.read too. AI Manager
  // step 3: the AI Manager tab for the Owner; Tenant helper, Front desk AI and Accountant AI step 6:
  // their tabs for the Owner.
  settings: [
    "settings.manage",
    "operations.status.read",
    "ai_manager.manage",
    "tenant_helper.manage",
    "front_desk_ai.manage",
    "accountant_ai.manage",
  ],
  access: ["identity.manage_access"],
  // General Ledger (owner plan 03/11/2026, rights table L1): Owner and Manager read the ledger.
  // Ledger design 5 (DL-345, owner 04/12/2026 PRD answer 4): the Owner and the Manager.
  loverview: ["ledger.read"],
  exreqs: ["expenses.request"],
  expenses: ["ledger.read"],
  bills: ["ledger.read"],
  journal: ["ledger.read"],
  needscheck: ["ledger.read"],
  chart: ["ledger.read"],
  // Ledger design 6 (DL-346): read by the Owner and the Manager, typed only by the Owner
  // (ledger.opening_balances, checked on the page and on the server).
  lopening: ["ledger.read"],
  statements: ["ledger.read"],
  budget: ["ledger.read"],
  fassets: ["ledger.read"],
  bankcash: ["ledger.read"],
  lclose: ["ledger.read"],
  // Accountant AI (DL-282): the "Books check" right, in the Owner's bundle; the Owner gives it to
  // the accountant.
  bookscheck: ["accountant_ai.books_check"],
  booksrec: ["ledger.read"],
  // HRIS phase 6 (rights table, DB plan 03/11/2026): each tab needs its read right.
  // HR design 3 (DL-355): each card needs its own read right, so any one of the three opens
  // the page; the server leaves out the cards the person may not see.
  hroverview: ["hr.employees.read", "hr.attendance.read", "hr.salaries.read"],
  employees: ["hr.employees.read"],
  loans: ["hr.salaries.read"],
  payroll: ["hr.salaries.read"],
  attendance: ["hr.attendance.read"],
  // Telegram bots step 2c (DL-128): Owner and Manager for now.
  tglinks: ["telegram.read"],
  tgsent: ["telegram.read"],
  tgcontact: ["telegram.contact"],
  tgfaq: ["telegram.faq", "telegram.contact"],
  tgnotices: ["telegram.read"],
  tghealth: ["telegram.read"],
  account: null,
};

/** May the person see this page? Unknown access (null) shows everything. */
export function pageAllowed(
  page: PageId,
  capabilities: ReadonlySet<string> | null,
): boolean {
  const needs = PAGE_NEEDS[page];
  if (needs === null || capabilities === null) return true;
  return needs.some((capability) => capabilities.has(capability));
}

/** The pages of a menu item the person may see, in tab order. */
export function allowedPagesOf(
  item: MenuItem,
  capabilities: ReadonlySet<string> | null,
): PageId[] {
  return (item.tabs ?? [item.page]).filter((page) =>
    pageAllowed(page, capabilities),
  );
}

/** The tab groups of a menu item the person may see (empty groups left out); none without groups. */
export function allowedGroupsOf(
  item: MenuItem,
  capabilities: ReadonlySet<string> | null,
  language: Language,
): AllowedGroup[] {
  return (item.groups ?? []).flatMap((group) => {
    const pages = group.pages.filter((page) => pageAllowed(page, capabilities));
    return pages.length === 0
      ? []
      : [
          {
            id: group.id,
            label: group.label[language === "en" ? 0 : 1],
            pages,
          },
        ];
  });
}

// Owner 16/11/2026: inside the Spending group the first page is just "Requests".
const SWITCH_NAMES: Partial<Record<PageId, readonly [string, string]>> = {
  exreqs: ["Requests", "សំណើ"],
};

/** A page's name on the switch inside a tab group. */
export function switchName(page: PageId, language: Language): string {
  const short = SWITCH_NAMES[page];
  return short === undefined
    ? pageName(page, language)
    : short[language === "en" ? 0 : 1];
}

export const PAGE_IDS = Object.keys(PAGE_NAMES) as PageId[];

export function pageName(page: PageId, language: Language): string {
  return PAGE_NAMES[page][language === "en" ? 0 : 1];
}

export function menuItemName(item: MenuItem, language: Language): string {
  return item.label === undefined
    ? pageName(item.page, language)
    : item.label[language === "en" ? 0 : 1];
}

/** The menu item that holds a page, directly or as one of its tabs; null for My account. */
export function menuItemFor(page: PageId): MenuItem | null {
  for (const group of MENU) {
    for (const item of group.items) {
      if (item.page === page || item.tabs?.includes(page) === true) return item;
    }
  }
  return null;
}

export function groupLabel(group: MenuGroup, language: Language): string {
  return group.label === null ? "" : group.label[language === "en" ? 0 : 1];
}

export function isPageId(value: string): value is PageId {
  return Object.prototype.hasOwnProperty.call(PAGE_NAMES, value);
}

/**
 * The page named by an address such as "#/units" or "#/units/<Unit id>"; Home for anything
 * else.
 */
export function pageFromHash(hash: string): PageId {
  const name = stripQuery(hash).replace(/^#\/?/, "").split("/")[0] ?? "";
  return isPageId(name) ? name : "home";
}

/** V1-058 R2: the record an address opens inside its page ("#/units/<id>"), or null. */
export function detailFromHash(hash: string): string | null {
  const parts = stripQuery(hash).replace(/^#\/?/, "").split("/");
  if (parts.length < 2 || !isPageId(parts[0] ?? "")) return null;
  let detail: string;
  try {
    detail = decodeURIComponent(parts.slice(1).join("/"));
  } catch {
    // A broken address such as "#/units/%E0" opens the page itself.
    return null;
  }
  return detail === "" ? null : detail;
}

/** UI v81 (B2): an address may end with "?tab=<sub-tab>"; the page and record ignore it. */
function stripQuery(hash: string): string {
  const at = hash.indexOf("?");
  return at < 0 ? hash : hash.slice(0, at);
}

/** UI v81 (B2): the sub-tab kept in the address ("#/settings?tab=rates"), or null. */
export function subTabFromHash(hash: string): string | null {
  return queryFromHash(hash, "tab");
}

/**
 * UI v81 round 3: one value kept after "?" in the address ("#/home?tasks=overdue" gives
 * "overdue" for "tasks"), or null when the address has none.
 */
export function queryFromHash(hash: string, key: string): string | null {
  const at = hash.indexOf("?");
  if (at < 0) return null;
  return new URLSearchParams(hash.slice(at + 1)).get(key);
}

export function hashForPage(page: PageId, detail?: string): string {
  return detail === undefined
    ? `#/${page}`
    : `#/${page}/${encodeURIComponent(detail)}`;
}

/**
 * UI v81 (owner 08/11/2026, section D item 14): the sub-tabs inside one page, shown as the menu
 * item's sub-items. A sub-item links to the same address as the sub-tab row writes
 * ("#/access?tab=roles"), so no address changes. The ids and names are the pages' own
 * (access, settings/text.ts); a sub-tab shows only to a person who holds one of its
 * capabilities (null: everyone who sees the page). Approvals has one view since DL-222
 * (owner 12/11/2026: a short-stay damage charge needs no approval), so it has no sub-items.
 */
export interface PageSubTab {
  id: string;
  label: readonly [string, string];
  needs?: readonly string[];
}

const PAGE_SUB_TABS: Partial<Record<PageId, readonly PageSubTab[]>> = {
  // Leasing batch (owner 13/11/2026): the Short stays tabs (shortstays/text.ts tab_*). Owner
  // 13/11 evening: the Weekly report moved to Reports and Booking sites to Settings.
  shortstays: [
    { id: "cal", label: ["Calendar", "ប្រតិទិន"] },
    { id: "list", label: ["Bookings", "ការកក់"] },
    { id: "clean", label: ["Housekeeping", "ការសម្អាត"] },
  ],
  access: [
    { id: "users", label: ["Users", "អ្នកប្រើ"] },
    { id: "roles", label: ["Roles", "តួនាទី"] },
    { id: "signin", label: ["Sign-in and security", "ការចូល និងសុវត្ថិភាព"] },
    { id: "history", label: ["History", "ប្រវត្តិ"] },
  ],
  settings: [
    {
      id: "business",
      label: ["Business", "អាជីវកម្ម"],
      needs: ["settings.manage"],
    },
    {
      id: "rates",
      label: ["Utility rates", "អត្រាទឹកភ្លើង"],
      needs: ["settings.manage"],
    },
    {
      id: "services",
      label: ["Monthly services", "សេវាប្រចាំខែ"],
      needs: ["settings.manage"],
    },
    {
      id: "units",
      label: ["Unit setup", "ការរៀបចំបន្ទប់"],
      needs: ["settings.manage"],
    },
    {
      id: "sites",
      label: ["Booking sites", "គេហទំព័រកក់"],
      needs: ["short_stays.approve"],
    },
    {
      id: "health",
      label: ["System health", "សុខភាពប្រព័ន្ធ"],
      needs: ["settings.manage", "operations.status.read"],
    },
  ],
};

/**
 * Browser test 25/11/2026, bug 3: Settings keeps its tab in the path ("#/settings/rates"), not
 * after "?tab=", so its menu sub-items link there; "?tab=" is its tabs' own inner switch.
 */
const SUB_TABS_IN_PATH: ReadonlySet<PageId> = new Set<PageId>(["settings"]);

/** One sub-item of a menu item: a page tab or an in-page sub-tab. */
export interface SubItem {
  key: string;
  href: string;
  label: string;
  /** The open page (and sub-tab) is this one. */
  current: boolean;
}

/**
 * The sub-items of a menu item the person may see: its page tabs (Leases → Leases, Notices,
 * Move-outs) or its in-page sub-tabs (Users and access → Users, Roles, …).
 * Fewer than two means the item has no "⌄". `tab` is the sub-tab in the address, null for the
 * page's first one. `detail` is the address's part after the page ("rates" in
 * "#/settings/rates"), which is the tab of a page that keeps it in the path.
 */
export function subItemsOf(
  item: MenuItem,
  page: PageId,
  tab: string | null,
  capabilities: ReadonlySet<string> | null,
  language: Language,
  detail: string | null = null,
): SubItem[] {
  const groups = allowedGroupsOf(item, capabilities, language);
  const first = groups[0];
  if (groups.length > 1 || (first !== undefined && first.pages.length > 1)) {
    return groups.map((group) => ({
      key: group.id,
      href: hashForPage(group.pages[0] ?? item.page),
      label: group.label,
      current: group.pages.includes(page),
    }));
  }
  const pages = allowedPagesOf(item, capabilities);
  if (pages.length > 1) {
    return pages.map((tabPage) => ({
      key: tabPage,
      href: hashForPage(tabPage),
      label: pageName(tabPage, language),
      current: tabPage === page,
    }));
  }
  const subTabs = (PAGE_SUB_TABS[item.page] ?? []).filter(
    (subTab) =>
      subTab.needs === undefined ||
      capabilities === null ||
      subTab.needs.some((capability) => capabilities.has(capability)),
  );
  if (subTabs.length < 2) return [];
  const here = item.page === page;
  const inPath = SUB_TABS_IN_PATH.has(item.page);
  const open = inPath ? detail : tab;
  return subTabs.map((subTab, index) => ({
    key: subTab.id,
    href: inPath
      ? hashForPage(item.page, subTab.id)
      : `${hashForPage(item.page)}?tab=${encodeURIComponent(subTab.id)}`,
    label: subTab.label[language === "en" ? 0 : 1],
    current: here && (open === null ? index === 0 : open === subTab.id),
  }));
}

/** The key a menu group is remembered under (folded or open) on the device. */
export function menuGroupKey(group: MenuGroup): string {
  return group.label === null ? "home" : group.label[0].toLowerCase();
}
