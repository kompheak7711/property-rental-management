// UI standard UX-01 (DL-388), proposed test P1, the page-header part. A screen's head is
// drawn by PageHeader (shell/layouts.tsx) and by nothing else: a screen file outside shell/
// uses no PageHead and no TabHead, writes no <h1> of its own and no head class. The files that
// did on 08/12/2026 are listed below; each leaves the list when it moves onto PageHeader, and
// the list may only get shorter. The card-grid classes of P1 (ui-kpis, ui-subtabs,
// hr-ov-tiles) join in the pull request that builds CardGrid on every page.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RULES: readonly (readonly [string, RegExp])[] = [
  ["uses PageHead", /<PageHead\b/],
  ["uses TabHead", /<TabHead\b/],
  ["writes its own <h1>", /<h1\b/],
  [
    "writes a head class (ui-head, shell-head)",
    /["'`][^"'`\n]*(?<![\w-])(?:ui-head|shell-head[\w-]*)(?![\w-])/,
  ],
];

/** Not screens of the signed-in app. shell/ holds the shared parts themselves. signin/ is the
 *  sign-in screen: it is shown before the app's frame, has no page header and keeps its own
 *  <h1> (the standard covers the signed-in app only). test/ holds test tools. */
const SKIPPED = ["shell/", "signin/", "test/"];

/** The files that still build their own head. Only ever remove a line. */
const NOT_MOVED_YET: ReadonlySet<string> = new Set([
  "accountantai/AccountantAiHistoryPage.tsx",
  "aimanager/AiManagerHistoryPage.tsx",
  "aioffice/AiOfficePage.tsx",
  "customers/CustomerDetail.tsx",
  "customers/CustomerDialogs.tsx",
  "customers/CustomersList.tsx",
  "frontdeskai/FrontDeskAiHistoryPage.tsx",
  "history/HistoryPage.tsx",
  "hr/AttendancePage.tsx",
  "hr/EmployeesPage.tsx",
  "hr/HrOverviewPage.tsx",
  "hr/LoansPage.tsx",
  "hr/PayrollPage.tsx",
  "inspections/InspectionsPage.tsx",
  "invoices/CreateInvoice.tsx",
  "invoices/InvoicesList.tsx",
  "leases/LeasesList.tsx",
  "ledger/BankCashPage.tsx",
  "ledger/BillsTab.tsx",
  "ledger/BooksCheckPage.tsx",
  "ledger/BudgetPage.tsx",
  "ledger/ExpensesTab.tsx",
  "ledger/FixedAssetsPage.tsx",
  "ledger/LedgerPage.tsx",
  "ledger/MonthEndPage.tsx",
  "ledger/OpeningPage.tsx",
  "ledger/OverviewPage.tsx",
  "ledger/RequestDetailView.tsx",
  "ledger/RequestsTab.tsx",
  "letters/LettersPage.tsx",
  "moveout/MoveoutPage.tsx",
  "parking/ParkingPage.tsx",
  "payments/PaymentsList.tsx",
  "payments/PaymentsPage.tsx",
  "problems/MonthlyReport.tsx",
  "problems/ProblemReportsPage.tsx",
  "products/ProductsPage.tsx",
  "quotations/QuotationsPage.tsx",
  "reports/ReportsPage.tsx",
  "reservations/ReservationsList.tsx",
  "settings/SettingsPage.tsx",
  "shortstays/BookingDetail.tsx",
  "shortstays/NewBooking.tsx",
  "shortstays/ShortStaysPage.tsx",
  "telegram/ContactOfficePage.tsx",
  "telegram/FaqPageView.tsx",
  "telegram/LinkedTenantsPage.tsx",
  "telegram/SentOnTelegramPage.tsx",
  "telegram/TelegramHealthPage.tsx",
  "telegram/VisitRequestsPageView.tsx",
  "tenanthelper/TenantHelperHistoryPage.tsx",
  "units/UnitsList.tsx",
  "utilities/MetersTab.tsx",
  "utilities/UtilitiesPage.tsx",
]);

/** Every screen file that breaks the rule, with what it does. */
function offenders(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const entry of readdirSync("src", { recursive: true })) {
    const file = String(entry).replaceAll("\\", "/");
    if (!file.endsWith(".tsx") || file.includes(".test.")) continue;
    if (SKIPPED.some((folder) => file.startsWith(folder))) continue;
    const source = readFileSync(join("src", file), "utf8");
    const why = RULES.filter(([, pattern]) => pattern.test(source)).map(
      ([name]) => name,
    );
    if (why.length > 0) found.set(file, why);
  }
  return found;
}

describe("One page header (UI standard UX-01, DL-388)", () => {
  it("TEST-FE-2770 (P1) no screen file outside shell/ builds its own page head: no PageHead, no TabHead, no <h1> and no head class, but for the listed files not moved yet; a moved file leaves the list", () => {
    const found = offenders();
    const fresh = [...found]
      .filter(([file]) => !NOT_MOVED_YET.has(file))
      .map(([file, why]) => `${file}: ${why.join(", ")}`);
    expect(
      fresh,
      "Draw the page head with PageHeader (docs/UI_STANDARD.md, UX-01). Never add a file to the list.",
    ).toEqual([]);
    const moved = [...NOT_MOVED_YET].filter((file) => !found.has(file));
    expect(
      moved,
      "These files no longer build their own head: remove them from the list.",
    ).toEqual([]);
  });
});
