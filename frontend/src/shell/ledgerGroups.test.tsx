import { describe, expect, it } from "vitest";

import { MENU, allowedPagesOf, menuItemName, subItemsOf } from "./navigation";

// Owner 28/11/2026: the Ledger is its own menu section; its five groups (owner 16/11/2026)
// are its menu items, and each item's pages are its tabs.
const section = MENU.find((group) => group.label?.[0] === "Ledger");

describe("Ledger tab groups (owner 16/11/2026)", () => {
  it("TEST-FE-2233 the 11 Ledger pages show as 5 tabs, the menu lists the 5, and a staff member sees only Spending", () => {
    expect(section).toBeDefined();
    if (section === undefined) return;
    expect(section.items.map((item) => menuItemName(item, "en"))).toEqual([
      // Ledger design 5 (DL-345): the Overview first; it needs ledger.read.
      "Overview",
      "Spending",
      "Books",
      "Financial reports",
      "Assets and cash",
      "Month-end close",
    ]);
    expect(section.items.flatMap((item) => item.tabs ?? [])).toEqual([
      "exreqs",
      "expenses",
      "bills",
      "journal",
      "needscheck",
      "chart",
      "statements",
      "budget",
      "fassets",
      "bankcash",
      "lclose",
      "bookscheck",
      // Ledger design 3 (DL-343): the Books reconciliation moved beside Month-end close.
      "booksrec",
    ]);
    const spending = section.items[1];
    expect(spending).toBeDefined();
    if (spending === undefined) return;
    const subs = subItemsOf(spending, "bills", null, null, "en");
    expect(subs.map((sub) => sub.label)).toEqual([
      "Expense requests",
      "Expenses",
      "Supplier bills",
    ]);
    expect(subs.find((sub) => sub.current)?.href).toBe("#/bills");
    // Without ledger.read only Expense requests is open: Spending alone, with no sub-items.
    const staff = new Set<string>(["expenses.request"]);
    expect(
      section.items.filter((item) => allowedPagesOf(item, staff).length > 0),
    ).toEqual([spending]);
    expect(allowedPagesOf(spending, staff)).toEqual(["exreqs"]);
    expect(subItemsOf(spending, "exreqs", null, staff, "en")).toEqual([]);
  });
});
