// Accountant AI step 4 (DL-282): the Books check page (Administration › Ledger › Books check).

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BooksCheckPage, describe as describeLine } from "./BooksCheckPage";
import type { BooksCheck, BooksCheckApi, BooksLine } from "./booksCheckClient";
import { LedgerError } from "./ledgerClient";

afterEach(() => {
  cleanup();
});

const UNUSUAL = "UNUSUAL:5b0e8f43-1a2b-4c3d-8e9f-0a1b2c3d4e5f";

function line(
  partial: Partial<BooksLine> & Pick<BooksLine, "key" | "kind">,
): BooksLine {
  return {
    group: "CHECK",
    ref: null,
    amount_cents: null,
    since: null,
    details: {},
    ai_reason: null,
    ...partial,
  };
}

const LINES: BooksLine[] = [
  line({
    key: "NEEDS_CHECK",
    kind: "NEEDS_CHECK",
    group: "FIX",
    since: "2026-11-22",
    details: { count: 2 },
  }),
  line({
    key: "CLOSE:BANK_MATCHED:2026-10-01",
    kind: "CLOSE_CHECK",
    group: "FIX",
    ref: "BANK_MATCHED",
    since: "2026-10-31",
    details: { month: "2026-10-01", open_items: 1 },
  }),
  line({
    key: "LATE_ADVANCE:r-57",
    kind: "LATE_ADVANCE",
    ref: "ER000057",
    amount_cents: 4000,
    since: "2026-11-21",
    details: {
      description: "Paint for U305",
      given_to: "Vuthy",
      days: 4,
      rule_days: 3,
    },
  }),
  line({
    key: UNUSUAL,
    kind: "UNUSUAL",
    ref: "EXP000042",
    amount_cents: 124000,
    since: "2026-11-20",
    details: {
      account_name: "Electricity",
      account_name_km: null,
      usual_cents: 48000,
      basis: "ACCOUNT",
      times_hundredths: 258,
    },
    ai_reason:
      "This is 2.6 times the usual $480.00 a month for Electricity over the last 6 months.",
  }),
  line({
    key: "BILL_DUE:b-1",
    kind: "BILL_DUE",
    ref: "SB000011",
    amount_cents: 8600,
    since: "2026-11-28",
    details: { supplier: "Water supply", reference: "W-2211", days: 3 },
  }),
  line({
    key: "BUDGET:6050:2026-11-01",
    kind: "BUDGET_OVER",
    group: "INFO",
    ref: "6050",
    amount_cents: 35400,
    since: "2026-11-01",
    details: {
      account_name: "Repairs and maintenance",
      account_name_km: null,
      budget_cents: 30000,
      month: "2026-11-01",
    },
  }),
  line({
    key: "OLD_INVOICES:abc",
    kind: "OLD_INVOICES",
    group: "INFO",
    amount_cents: 120700,
    since: "2026-09-12",
    details: {
      count: 3,
      invoices: ["INV-1", "INV-2", "INV-3"],
      units: ["U104", "U210", "U307"],
      oldest_days: 74,
    },
  }),
];

const DATA: BooksCheck = {
  today: "2026-11-25",
  last_run: {
    run_on: "2026-11-25",
    started_at: "2026-11-24T19:00:00Z",
    finished_at: "2026-11-24T19:00:20Z",
    status: "DONE",
    why: null,
  },
  lines: LINES,
  checked: [],
};

function fakeApi(extra: Partial<BooksCheckApi> = {}): BooksCheckApi {
  return {
    read: vi.fn(() => Promise.resolve(DATA)),
    mark: vi.fn(() => Promise.resolve()),
    ...extra,
  };
}

function show(api: BooksCheckApi, language: "en" | "km" = "en") {
  render(
    <BooksCheckPage active api={api} language={language} propertyId="prop-1" />,
  );
}

function group(name: string): HTMLElement {
  return screen.getByRole("region", { name: new RegExp(`^${name}`) });
}

describe("Books check page", () => {
  it("TEST-FE-2467 (DL-282, mock-up phase 4) the lines sit in 3 groups with their counts, the night check time and a button to the page that fixes each", async () => {
    const api = fakeApi();
    show(api);
    await screen.findByText("2 records wait in Needs check");
    expect(api.read).toHaveBeenCalledWith("prop-1");
    expect(screen.getByText("2 before month close")).toBeInTheDocument();
    expect(screen.getByText("3 to check")).toBeInTheDocument();
    expect(screen.getByText("2 for your information")).toBeInTheDocument();
    expect(
      screen.getByText("Night check: 25/11/2026 02:00."),
    ).toBeInTheDocument();

    const fix = group("Fix before month close");
    expect(
      within(fix).getByText(
        "The automatic posting could not post them. Waiting since 22/11/2026.",
      ),
    ).toBeInTheDocument();
    expect(
      within(fix).getByRole("link", { name: "Open Needs check" }),
    ).toHaveAttribute("href", "#/needscheck");
    expect(
      within(fix).getByText("October 2026 close: Bank reconciled is not done"),
    ).toBeInTheDocument();
    expect(
      within(fix).getByRole("link", { name: "Open Bank and cash" }),
    ).toHaveAttribute("href", "#/bankcash");
    // A line to fix is never marked as checked.
    expect(
      within(fix).queryByRole("button", { name: "Checked, it is fine" }),
    ).toBeNull();

    const check = group("Please check");
    expect(
      within(check).getByText(
        "ER000057, Paint for U305, advance given 21/11/2026 to Vuthy. 4 days, the rule is 3.",
      ),
    ).toBeInTheDocument();
    expect(
      within(check).getByRole("link", { name: "Open ER000057" }),
    ).toHaveAttribute("href", "#/exreqs/ER000057");
    expect(
      within(check).getByText("Supplier bill due in 3 days"),
    ).toBeInTheDocument();
    expect(
      within(check).getByText(
        "Water supply, bill W-2211, due 28/11/2026. Not fully paid yet.",
      ),
    ).toBeInTheDocument();
    expect(
      within(check).getAllByRole("button", { name: "Checked, it is fine" }),
    ).toHaveLength(3);

    const info = group("For your information");
    expect(
      within(info).getByText(
        "Repairs and maintenance budget over for November 2026",
      ),
    ).toBeInTheDocument();
    expect(within(info).getByText("$354.00 of $300.00")).toBeInTheDocument();
    expect(
      within(info).getByText("$54.00 over this month's approved budget."),
    ).toBeInTheDocument();
    expect(
      within(info).getByRole("link", { name: "Open Budget" }),
    ).toHaveAttribute("href", "#/statements?show=budget");
    expect(
      within(info).getByText("U104, U210, U307. The oldest is 74 days."),
    ).toBeInTheDocument();
    expect(
      within(info).getByRole("link", { name: "Open money owed" }),
    ).toHaveAttribute("href", "#/statements?show=customer-aging");
  });

  it("TEST-FE-2468 (DL-282) an unusual amount shows the AI's reason marked AI; without one the app's own words say how much over the usual it is", async () => {
    show(fakeApi());
    const title = await screen.findByText("Unusual amount: Electricity");
    const item = title.closest("li");
    expect(item).not.toBeNull();
    const card = within(item as HTMLElement);
    expect(card.getByText("AI")).toBeInTheDocument();
    expect(card.getByText("$1,240.00")).toBeInTheDocument();
    expect(
      card.getByText(
        "This is 2.6 times the usual $480.00 a month for Electricity over the last 6 months.",
      ),
    ).toBeInTheDocument();
    expect(card.getByRole("link", { name: "Open Expenses" })).toHaveAttribute(
      "href",
      "#/expenses",
    );
    const plain = LINES.find((item) => item.key === UNUSUAL);
    if (plain === undefined) throw new Error("The unusual line is missing");
    const own = describeLine("en", { ...plain, ai_reason: null });
    expect(own.why).toBe(
      "EXP000042, 20/11/2026. 2.6 times the usual $480.00 for this account over the last 6 months.",
    );
    const supplier = describeLine("en", {
      ...plain,
      ai_reason: null,
      details: { ...plain.details, basis: "SUPPLIER", times_hundredths: 300 },
    });
    expect(supplier.why).toContain(
      "3 times the usual $480.00 for this supplier",
    );
    expect(
      describeLine("en", { ...plain, kind: "BILL_LATE", details: { days: 1 } })
        .title,
    ).toBe("Supplier bill 1 day late");
    expect(
      describeLine("en", { ...plain, kind: "BILL_DUE", details: { days: 0 } })
        .title,
    ).toBe("Supplier bill due today");
  });

  it("TEST-FE-2469 (DL-282) Checked, it is fine needs a note; the line goes, the note shows under Checked lately, and a retry sends the same request", async () => {
    let checked = false;
    const api = fakeApi({
      read: vi.fn(() =>
        Promise.resolve<BooksCheck>(
          checked
            ? {
                ...DATA,
                lines: LINES.filter((item) => item.key !== "BILL_DUE:b-1"),
                checked: [
                  {
                    key: "BILL_DUE:b-1",
                    kind: "BILL_DUE",
                    ref: "SB000011",
                    amount_cents: 8600,
                    note: "Paid in cash on Friday",
                    by_name: "Kompheak",
                    at: "2026-11-25T03:15:00Z",
                  },
                ],
              }
            : DATA,
        ),
      ),
      mark: vi
        .fn()
        .mockRejectedValueOnce(new LedgerError(null))
        .mockImplementation(() => {
          checked = true;
          return Promise.resolve();
        }),
    });
    show(api);
    const title = await screen.findByText("Supplier bill due in 3 days");
    const item = within(title.closest("li") as HTMLElement);
    fireEvent.click(item.getByRole("button", { name: "Checked, it is fine" }));
    const note = item.getByLabelText("Note (kept in the history)");
    // The example fits a bill that is due (owner 28/11/2026).
    expect(note).toHaveAttribute(
      "placeholder",
      "For example: we pay it on Monday",
    );
    fireEvent.click(item.getByRole("button", { name: "Save" }));
    expect(
      item.getByText("Write a short note, so others know why it is fine."),
    ).toBeInTheDocument();
    expect(note).toHaveAttribute("aria-invalid", "true");
    expect(api.mark).not.toHaveBeenCalled();

    fireEvent.change(note, { target: { value: "  Paid in cash on Friday " } });
    fireEvent.click(item.getByRole("button", { name: "Save" }));
    await item.findByRole("alert");
    fireEvent.click(item.getByRole("button", { name: "Save" }));
    await screen.findByText("Marked as checked: Supplier bill due in 3 days.");
    expect(api.mark).toHaveBeenCalledTimes(2);
    const [first, second] = vi.mocked(api.mark).mock.calls;
    expect(first?.slice(0, 3)).toEqual([
      "prop-1",
      "BILL_DUE:b-1",
      "Paid in cash on Friday",
    ]);
    // The retry is the same request, so the server keeps one note.
    expect(second?.[3]).toBe(first?.[3]);
    await waitFor(() => {
      expect(screen.queryByText("Supplier bill due in 3 days")).toBeNull();
    });
    const lately = screen.getByRole("region", { name: "Checked lately" });
    expect(
      within(lately).getByText(
        'Supplier bill due SB000011: "Paid in cash on Friday" (Kompheak, 25/11/2026 10:15)',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("2 to check")).toBeInTheDocument();
  });

  it("TEST-FE-2470 (DL-282) a refused mark shows the server's words; Cancel closes the note; empty groups say Nothing here", async () => {
    const api = fakeApi({
      read: vi.fn(() =>
        Promise.resolve<BooksCheck>({
          ...DATA,
          last_run: null,
          lines: LINES.filter((item) => item.group === "CHECK"),
        }),
      ),
      mark: vi.fn(() =>
        Promise.reject(
          new LedgerError(422, "This line is not on the Books check now"),
        ),
      ),
    });
    show(api);
    const title = await screen.findByText("Bill not back after an advance");
    expect(
      screen.getByText("The night check has not run yet."),
    ).toBeInTheDocument();
    expect(
      within(group("Fix before month close")).getByText("Nothing here."),
    ).toBeInTheDocument();
    expect(
      within(group("For your information")).getByText("Nothing here."),
    ).toBeInTheDocument();
    const item = within(title.closest("li") as HTMLElement);
    fireEvent.click(item.getByRole("button", { name: "Checked, it is fine" }));
    fireEvent.change(item.getByLabelText("Note (kept in the history)"), {
      target: { value: "Bill is in the drawer" },
    });
    fireEvent.click(item.getByRole("button", { name: "Save" }));
    expect(await item.findByRole("alert")).toHaveTextContent(
      "This line is not on the Books check now",
    );
    fireEvent.click(item.getByRole("button", { name: "Cancel" }));
    expect(item.queryByLabelText("Note (kept in the history)")).toBeNull();
    expect(
      item.getByRole("button", { name: "Checked, it is fine" }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2471 (DL-282) the page reads again when it fails, says when the AI was off at night, and shows Khmer text", async () => {
    const read = vi
      .fn()
      .mockRejectedValueOnce(new LedgerError(null))
      .mockResolvedValue({
        ...DATA,
        last_run: { ...DATA.last_run, status: "NO_AI", why: "OFF" },
      });
    show(fakeApi({ read }));
    fireEvent.click(await screen.findByRole("button", { name: /try again/i }));
    expect(
      await screen.findByText(/The AI reasons were not written/),
    ).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(2);
    cleanup();
    show(fakeApi(), "km");
    // DL-341: the page head says what the page is for, in one line.
    expect(
      await screen.findByText(
        "កម្មវិធី និង AI គណនេយ្យករ ពិនិត្យសៀវភៅបញ្ជីរៀងរាល់យប់ និងរាល់ពេលអ្នកបើកទំព័រនេះ។",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("ត្រូវកែមុនបិទខែ")).toBeInTheDocument();
  });
});
