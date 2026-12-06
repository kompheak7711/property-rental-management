import { describe, expect, it } from "vitest";

import { MENU, allowedPagesOf, menuItemName, subItemsOf } from "./navigation";

// Owner 28/11/2026: the Ledger is its own menu section; its five groups (owner 16/11/2026)
// are its menu items, and each item's pages are its tabs.
const section = MENU.find((group) => group.label?.[0] === "Ledger");

describe("Ledger tab groups (owner 16/11/2026)", () => {
  it("TEST-FE-2233 the 11 Ledger pages show as 5 tabs, the menu lists the 5, and a staff member sees only Money in and out", () => {
    expect(section).toBeDefined();
    if (section === undefined) return;
    expect(section.items.map((item) => menuItemName(item, "en"))).toEqual([
      // Ledger design 5 (DL-345): the Overview first; it needs ledger.read.
      "Overview",
      // Ledger design 6 (DL-346): then the jobs of the day.
      "Money in and out",
      "Financial reports",
      "Month end",
      "Accounting",
    ]);
    expect(section.items.flatMap((item) => item.tabs ?? [])).toEqual([
      "bankcash",
      "exreqs",
      "expenses",
      "bills",
      "statements",
      "budget",
      "lclose",
      "needscheck",
      "bookscheck",
      // Ledger design 3 (DL-343): the Books reconciliation moved beside Month-end close.
      "booksrec",
      "journal",
      "chart",
      "fassets",
      // Ledger design 6 (DL-346): Opening balances is its own tab.
      "lopening",
    ]);
    const spending = section.items[1];
    expect(spending).toBeDefined();
    if (spending === undefined) return;
    const subs = subItemsOf(spending, "bills", null, null, "en");
    expect(subs.map((sub) => sub.label)).toEqual([
      "Bank and cash",
      "Expense requests",
      "Expenses",
      "Supplier bills",
    ]);
    expect(subs.find((sub) => sub.current)?.href).toBe("#/bills");
    // Without ledger.read only Expense requests is open: Money in and out alone, with no
    // sub-items, and its link opens Expense requests.
    const staff = new Set<string>(["expenses.request"]);
    expect(
      section.items.filter((item) => allowedPagesOf(item, staff).length > 0),
    ).toEqual([spending]);
    expect(allowedPagesOf(spending, staff)).toEqual(["exreqs"]);
    expect(subItemsOf(spending, "exreqs", null, staff, "en")).toEqual([]);
  });

  it('TEST-FE-2764 (DL-382, app test 06/12/2026 bug 2) in Khmer the Financial reports item is "របាយការណ៍", so its first tab\'s name shows once', () => {
    const reports = section?.items[2];
    expect(reports).toBeDefined();
    if (reports === undefined) return;
    expect(menuItemName(reports, "en")).toBe("Financial reports");
    expect(menuItemName(reports, "km")).toBe("របាយការណ៍");
    const tabs = subItemsOf(reports, "statements", null, null, "km");
    expect(tabs.map((tab) => tab.label)).toEqual([
      "របាយការណ៍ហិរញ្ញវត្ថុ",
      expect.any(String),
    ]);
    expect(tabs.map((tab) => tab.label)).not.toContain(
      menuItemName(reports, "km"),
    );
  });
});
