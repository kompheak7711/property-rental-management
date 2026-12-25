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
  InvoiceClientError,
  type InvoiceApi,
  type InvoiceResource,
} from "../invoiceClient";
import {
  createPaymentsApi,
  type LateChargeCard,
  type PaymentsApi,
} from "../payments/paymentsClient";
import { InvoiceDetail } from "./InvoiceDetail";
import type { InvoicesData } from "./invoicesData";

afterEach(() => {
  cleanup();
});

const usd = (cents: number) => ({
  currency: "USD" as const,
  minor_units: cents,
});

const INVOICE: InvoiceResource = {
  id: "inv-6",
  property_id: "property-1",
  customer_id: "cust-lim",
  lease_id: "lease-204",
  invoice_number: "INV260006",
  category: "RENT",
  status: "PARTIALLY_PAID",
  invoice_date: "2026-09-25",
  due_date: "2026-10-05",
  billing_period: null,
  version: 1,
  original_total: usd(45_000),
  adjusted_total: usd(45_000),
  active_application_total: usd(9_700),
  outstanding_balance: usd(35_300),
  lines: [
    {
      id: "line-1",
      sequence: 1,
      description: "Rent, October",
      category: "RENT",
      original_amount: usd(45_000),
      adjusted_amount: usd(45_000),
      outstanding_balance: usd(35_300),
      source: {},
      calculation_evidence: {},
      period: { start: "2026-10-01", end: "2026-10-31" },
    },
  ],
  adjustments: [],
  void_event: null,
  evidence: { issued_at: "2026-09-25T00:00:00Z" },
};

const DATA: InvoicesData = {
  invoices: [INVOICE],
  names: new Map([["cust-lim", "Lim Sophal"]]),
  phones: new Map(),
  leaseUnits: new Map([["lease-204", "U204"]]),
  customerUnits: new Map([["cust-lim", "U204"]]),
  customerLeases: new Map([["cust-lim", "lease-204"]]),
  capabilities: [],
};

const CARD: LateChargeCard = {
  chargeId: "charge-6",
  lateInvoice: null,
  invoiceId: "inv-6",
  customerId: "cust-lim",
  payableAt: "2026-10-05T17:00:00Z",
  chargedAt: "2026-10-05T17:00:00Z",
  fullRate: true,
  byApp: true,
  addedBy: null,
  unpaidAtCharge: 35_300,
  rateBasisPoints: 1000,
  original: 3_530,
  now: 3_530,
  stillOwed: 2_530,
  paid: 1_000,
  changes: [],
  paidBy: [
    {
      kind: "PAYMENT",
      paymentId: "pay-31",
      receiptNumber: "RCP260031",
      amount: 1_000,
      at: "2026-10-10T03:00:00Z",
    },
  ],
};

function invoiceApi(): Pick<
  InvoiceApi,
  "get" | "issue" | "adjust" | "void" | "createWithItems" | "deleteDraft"
> {
  return {
    get: vi.fn(() => Promise.resolve(INVOICE)),
    issue: vi.fn(),
    adjust: vi.fn(),
    void: vi.fn(),
    createWithItems: vi.fn(),
    deleteDraft: vi.fn(),
  };
}

function lateApi(card: LateChargeCard | null = CARD) {
  return {
    lateCharge: vi.fn<PaymentsApi["lateCharge"]>(() => Promise.resolve(card)),
    reduceLateCharge: vi.fn<PaymentsApi["reduceLateCharge"]>(() =>
      Promise.resolve(),
    ),
  };
}

function show(
  late: Pick<PaymentsApi, "lateCharge" | "reduceLateCharge">,
  capabilities: ReadonlySet<string> | null = null,
) {
  render(
    <InvoiceDetail
      api={invoiceApi()}
      capabilities={capabilities}
      data={DATA}
      invoiceId="inv-6"
      language="en"
      lateApi={late}
      onChanged={vi.fn()}
      propertyId="property-1"
      today="2026-10-25"
    />,
  );
}

function card() {
  return screen.getByRole("region", { name: "Late-payment charge" });
}

/** UI standard UX-15 (DL-392): a control for a user without its right. */
const LOCKED = 'disabled, "Manager only" beside';
/** UI standard UX-15 (DL-392): the same control for a user with the right. */
const OPEN = "enabled, nothing beside";

/**
 * How a control that needs a right looks: "not shown", or "enabled" or "disabled" with the
 * text beside it in its unit (UI standard UX-15, DL-392).
 */
function looks(control: HTMLElement | null): string {
  if (control === null) return "not shown";
  const state =
    control instanceof HTMLButtonElement && control.disabled
      ? "disabled"
      : "enabled";
  const next = control.nextElementSibling;
  if (next === null || next.matches("a, button, details, .ui-withnote"))
    return `${state}, nothing beside`;
  const unit =
    control.parentElement?.classList.contains("ui-withnote") === true
      ? ""
      : ", not one unit with it";
  return `${state}, "${next.textContent}" beside${unit}`;
}

describe("V1-058 R5d late-payment card", () => {
  it("TEST-FE-2258 a charge that is a Late-payment Invoice shows a link to that Invoice, and no Receive payment or Reduce button of its own", async () => {
    const late = lateApi({
      ...CARD,
      chargeId: null,
      lateInvoice: { id: "inv-9", number: "INV260040", status: "UNPAID" },
      stillOwed: 3_530,
      paid: 0,
      paidBy: [],
    });
    show(
      late,
      new Set([
        "invoices.read",
        "payments.record",
        "late_payment.charge_correction",
      ]),
    );
    const section = await screen.findByRole("region", {
      name: "Late-payment charge",
    });
    expect(
      within(section).getByRole("link", { name: "INV260040" }),
    ).toHaveAttribute("href", "#/invoices/inv%3Ainv-9");
    expect(
      within(section).getByText(
        /This charge is a Late-payment Invoice\. Receive money for it, lower it or make it Void on that Invoice/,
      ),
    ).toBeInTheDocument();
    expect(
      within(section).getByText("Unpaid on 06/10/2026"),
    ).toBeInTheDocument();
    expect(within(section).getAllByText("$35.30")).toHaveLength(2);
    expect(
      within(section).queryByRole("link", { name: /Receive payment/ }),
    ).toBeNull();
    expect(
      within(section).queryByRole("button", { name: /Reduce or waive/ }),
    ).toBeNull();

    // The client reads the card the server sends for such a charge: no charge id, the Invoice.
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                charge_id: null,
                late_invoice: {
                  invoice_id: "inv-9",
                  invoice_number: "INV260040",
                  status: "UNPAID",
                },
                invoice_id: "inv-6",
                customer_id: "cust-1",
                payable_at: "2026-10-06T00:00:00+07:00",
                charged_at: "2026-10-06T00:00:00+07:00",
                decision_outcome: "CONFIRMED_DEFAULT",
                calculated_default_usd_cents: 3_530,
                by_app: true,
                added_by: null,
                unpaid_at_charge_usd_cents: 35_300,
                rate_basis_points: 1000,
                original_usd_cents: 3_530,
                now_usd_cents: 3_530,
                still_owed_usd_cents: 3_530,
                paid_usd_cents: 0,
                changes: [],
                paid_by: [],
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        ),
      ),
    );
    try {
      const read = await createPaymentsApi().lateCharge("property-1", "inv-6");
      expect(read?.chargeId).toBeNull();
      expect(read?.lateInvoice).toEqual({
        id: "inv-9",
        number: "INV260040",
        status: "UNPAID",
      });
      expect(read?.fullRate).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("TEST-FE-923 shows what was unpaid, the charge the app added, what paid it and what is still owed; a Manager-only change is disabled for Staff, with Manager only beside it", async () => {
    const late = lateApi({
      ...CARD,
      now: 3_000,
      stillOwed: 2_000,
      changes: [
        {
          kind: "REDUCTION",
          previous: 3_530,
          resulting: 3_000,
          at: "2026-10-12T02:00:00Z",
          by: "Chan Sophea",
          reasonCode: "PAID_ON_TIME_RECORDED_LATE",
          whatHappened: "Paid at the desk on the 4th.",
          reason: "Paid on time but recorded late",
        },
      ],
    });
    show(late, new Set(["invoices.read", "payments.record"]));
    await screen.findByRole("region", { name: "Late-payment charge" });
    expect(late.lateCharge).toHaveBeenCalledWith("property-1", "inv-6");
    const section = card();
    // The chip and the change row.
    expect(within(section).getAllByText("Reduced")).toHaveLength(2);
    expect(
      within(section).getByText("Unpaid on 06/10/2026"),
    ).toBeInTheDocument();
    expect(
      within(section).getByText("Added by the app on 06/10/2026, 00:00."),
    ).toBeInTheDocument();
    expect(
      within(section).getByText(
        "By Chan Sophea on 12/10/2026 09:00. Paid on time but recorded late. Paid at the desk on the 4th.",
      ),
    ).toBeInTheDocument();
    expect(
      within(section).getByRole("link", { name: "RCP260031" }),
    ).toHaveAttribute("href", "#/payments/receipt%3Apay-31");
    expect(within(section).getByText("$20.00")).toBeInTheDocument();
    expect(
      within(section).getByRole("link", { name: /Receive payment/ }),
    ).toHaveAttribute("href", "#/payments/receive%3Acust-lim%3Acharge-6");
    expect(
      screen.getByText(
        "This Invoice is overdue. The app added a late-payment charge of $35.30 on 06/10/2026.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Late-payment charge reduced to $30.00 by Chan Sophea. Paid on time but recorded late",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("$10.00 paid to the late-payment charge from RCP260031"),
    ).toBeInTheDocument();

    // UI standard UX-15 (DL-392; owner 14/12/2026): for Staff, Adjust charge is a plain
    // disabled button with "Manager only" beside it.
    const locked = within(section).queryByRole("button", {
      name: /Adjust charge/,
    });
    expect(looks(locked)).toBe(LOCKED);
    if (locked !== null) fireEvent.click(locked);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("TEST-FE-2787 (UX-15, DL-392) Adjust charge needs late_payment.charge_correction: a user with it sees no Manager only on the card, a user without it sees a plain disabled button with Manager only beside it; a charge that is a Late-payment Invoice shows no Manager only", async () => {
    const WITH = new Set(["invoices.read", "late_payment.charge_correction"]);
    const WITHOUT = new Set(["invoices.read"]);

    show(lateApi(), WITH);
    let section = await screen.findByRole("region", {
      name: "Late-payment charge",
    });
    expect
      .soft(
        looks(within(section).queryByRole("button", { name: /Adjust charge/ })),
        "Adjust charge for a user with late_payment.charge_correction",
      )
      .toBe(OPEN);
    expect
      .soft(
        section.textContent,
        "the card for a user with late_payment.charge_correction",
      )
      .not.toContain("Manager only");
    cleanup();

    show(lateApi(), WITHOUT);
    section = await screen.findByRole("region", {
      name: "Late-payment charge",
    });
    const locked = within(section).queryByRole("button", {
      name: /Adjust charge/,
    });
    expect
      .soft(
        looks(locked),
        "Adjust charge for a user without late_payment.charge_correction",
      )
      .toBe(LOCKED);
    // A plain disabled button: no lock icon, and a click does nothing.
    expect
      .soft(
        locked?.querySelector("svg") ?? null,
        "the lock icon on Adjust charge for a user without late_payment.charge_correction",
      )
      .toBeNull();
    if (locked !== null) fireEvent.click(locked);
    expect
      .soft(
        screen.queryByRole("dialog"),
        "the dialog after a click on Adjust charge without late_payment.charge_correction",
      )
      .toBeNull();
    expect
      .soft(
        screen.queryByText("Only a Manager or the Owner can do this."),
        "the line after a click on Adjust charge without late_payment.charge_correction",
      )
      .toBeNull();
    cleanup();

    // The charge is a Late-payment Invoice: it is changed on that Invoice, so the card has no
    // Adjust charge and no "Manager only".
    for (const [who, rights] of [
      ["with", WITH],
      ["without", WITHOUT],
    ] as const) {
      show(
        lateApi({
          ...CARD,
          chargeId: null,
          lateInvoice: { id: "inv-9", number: "INV260040", status: "UNPAID" },
          stillOwed: 3_530,
          paid: 0,
          paidBy: [],
        }),
        rights,
      );
      section = await screen.findByRole("region", {
        name: "Late-payment charge",
      });
      expect
        .soft(
          section.textContent,
          `the card of a Late-payment Invoice charge for a user ${who} late_payment.charge_correction`,
        )
        .not.toContain("Manager only");
      cleanup();
    }
  });

  it("TEST-FE-924 Reduce or waive needs a choice, an amount between what is paid and the charge, a reason and what happened, and saves once", async () => {
    const late = lateApi();
    late.reduceLateCharge
      .mockRejectedValueOnce(new InvoiceClientError(null, "NETWORK", true))
      .mockResolvedValue(undefined);
    show(late);
    await screen.findByRole("region", { name: "Late-payment charge" });
    fireEvent.click(
      within(card()).getByRole("button", { name: /Adjust charge/ }),
    );
    const dialog = screen.getByRole("dialog");
    // Something is paid, so Waive is not possible (owner, round 6).
    expect(within(dialog).getByLabelText(/^Waive/)).toBeDisabled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save change" }),
    );
    expect(
      within(dialog).getByText("Choose Reduce or Waive."),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Choose a reason.")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Write what happened."),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByLabelText(/^Reduce/));
    fireEvent.change(within(dialog).getByLabelText("Reduced amount"), {
      target: { value: "5.00" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "WRONG_INVOICE" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^What happened/), {
      target: { value: "RCP260031 was recorded on the wrong Invoice." },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save change" }),
    );
    expect(
      within(dialog).getByText(
        "Enter an amount of at least $10.00 and less than $35.30.",
      ),
    ).toBeInTheDocument();
    expect(late.reduceLateCharge).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText("Reduced amount"), {
      target: { value: "12.50" },
    });
    expect(
      within(dialog).getByText(
        "The charge goes from $35.30 to $12.50. The Customer still owes $2.50 of it.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save change" }),
    );
    await within(dialog).findByText(/We could not tell if this was saved/);
    expect(within(dialog).getByLabelText(/^Reason/)).toBeDisabled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save change" }),
    );
    await screen.findByText("Late-payment charge changed for INV260006.");

    expect(late.reduceLateCharge).toHaveBeenCalledTimes(2);
    const [first, second] = late.reduceLateCharge.mock.calls;
    expect(first?.slice(0, 4)).toEqual([
      "charge-6",
      1_250,
      "WRONG_INVOICE",
      "RCP260031 was recorded on the wrong Invoice.",
    ]);
    expect(second?.[4]).toBe(first?.[4]);
    await waitFor(() => {
      expect(late.lateCharge).toHaveBeenCalledTimes(2);
    });
  });

  it("TEST-FE-926 waives an unpaid charge to $0.00; no charge shows no card; a failed read offers Retry", async () => {
    const late = lateApi({ ...CARD, paid: 0, stillOwed: 3_530, paidBy: [] });
    show(late);
    await screen.findByRole("region", { name: "Late-payment charge" });
    fireEvent.click(
      within(card()).getByRole("button", { name: /Adjust charge/ }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText(/^Waive/));
    expect(
      within(dialog).getByText(
        "The charge on INV260006 becomes $0.00. Nothing is owed.",
      ),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "OTHER_STAFF_MISTAKE" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^What happened/), {
      target: { value: "Typed the wrong Due Date." },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save change" }),
    );
    await screen.findByText("Late-payment charge changed for INV260006.");
    expect(late.reduceLateCharge.mock.calls[0]?.slice(1, 3)).toEqual([
      0,
      "OTHER_STAFF_MISTAKE",
    ]);
    cleanup();

    show(lateApi(null));
    await screen.findByText(/It became overdue on 06\/10\/2026/);
    expect(
      screen.queryByRole("region", { name: "Late-payment charge" }),
    ).toBeNull();
    cleanup();

    const failing = {
      lateCharge: vi
        .fn<PaymentsApi["lateCharge"]>()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(CARD),
      reduceLateCharge: vi.fn<PaymentsApi["reduceLateCharge"]>(),
    };
    show(failing);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByRole("region", { name: "Late-payment charge" });
  });

  it("TEST-FE-927 names a person-made charge, an undone reduction and a late job run; a Deposit-paid charge is not offered for reduction; the chips follow the amounts", async () => {
    show(
      lateApi({
        ...CARD,
        byApp: false,
        addedBy: "Kongkear",
        fullRate: false,
        // The job ran two days late; what was unpaid was measured on 06/10.
        payableAt: "2026-10-07T20:12:00Z",
        changes: [
          {
            kind: "REDUCTION",
            previous: 3_530,
            resulting: 3_000,
            at: "2026-10-12T02:00:00Z",
            by: "Chan Sophea",
            reasonCode: null,
            whatHappened: null,
            reason: "Typed in the wrong amount",
          },
          {
            kind: "REDUCTION_REVERSAL",
            previous: 3_000,
            resulting: 3_530,
            at: "2026-10-13T02:00:00Z",
            by: "Kongkear",
            reasonCode: null,
            whatHappened: null,
            reason: "The reduction was a mistake",
          },
        ],
        paidBy: [
          {
            kind: "DEPOSIT",
            paymentId: null,
            receiptNumber: null,
            amount: 1_000,
            at: "2026-10-20T03:00:00Z",
          },
        ],
      }),
      new Set(["invoices.read", "late_payment.charge_correction"]),
    );
    const section = await screen.findByRole("region", {
      name: "Late-payment charge",
    });
    expect(
      within(section).getByText("Unpaid on 06/10/2026"),
    ).toBeInTheDocument();
    expect(within(section).getByText("Added")).toBeInTheDocument();
    expect(
      within(section).getByText("Added by Kongkear on 06/10/2026, 00:00."),
    ).toBeInTheDocument();
    expect(within(section).getByText("Reduction undone")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This Invoice is overdue. A late-payment charge of $35.30 was added on 06/10/2026.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Late-payment charge $35.30 added by Kongkear"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Late-payment charge reduction undone: back to $35.30, by Kongkear. The reduction was a mistake",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("$10.00 paid to the late-payment charge from Deposit"),
    ).toBeInTheDocument();
    expect(
      within(section).queryByRole("button", { name: /Adjust charge/ }),
    ).toBeNull();
    expect(
      within(section).getByText(/A Deposit paid part of this charge/),
    ).toBeInTheDocument();
    // Without payments.record there is no Receive payment link.
    expect(
      within(section).queryByRole("link", { name: /Receive payment/ }),
    ).toBeNull();
    cleanup();

    show(lateApi({ ...CARD, stillOwed: 0, paid: 3_530 }));
    expect(
      within(
        await screen.findByRole("region", { name: "Late-payment charge" }),
      ).getAllByText("Paid")[0],
    ).toHaveClass("ui-chip");
    cleanup();

    show(lateApi({ ...CARD, now: 0, stillOwed: 0, paid: 0, paidBy: [] }));
    const waived = await screen.findByRole("region", {
      name: "Late-payment charge",
    });
    expect(within(waived).getAllByText("Waived")[0]).toHaveClass("ui-chip");
    expect(
      within(waived).queryByRole("button", { name: /Adjust charge/ }),
    ).toBeNull();
  });
});

/** A browser moves the focus to the button that is pressed; `fireEvent.click` does not. */
function focusPressed(event: Event): void {
  if (event.target instanceof Element) event.target.closest("button")?.focus();
}

describe("The page of one Invoice after a late-payment change (UX-45)", () => {
  beforeEach(() => {
    document.addEventListener("click", focusPressed, true);
  });

  afterEach(() => {
    document.removeEventListener("click", focusPressed, true);
  });

  const LOADING_AGAIN =
    "This Invoice changed meanwhile. Loading it as it is now…";
  const NOT_LOADED =
    "This Invoice changed meanwhile, and it could not be loaded again. Check the connection and press Retry.";
  const SHOWN_AGAIN =
    "This Invoice changed meanwhile. It is shown again as it is now; check it and try again.";
  const SAVED = "Late-payment charge changed for INV260006.";
  const LOADING = "Loading the Invoice…";
  const FAILED =
    "The Invoices could not be loaded. Check the connection and try again.";
  const SENTENCES = [
    LOADING_AGAIN,
    NOT_LOADED,
    SHOWN_AGAIN,
    SAVED,
    LOADING,
    FAILED,
  ];

  // Another payment came in meanwhile: $97.00 received before, $107.00 now.
  const CHANGED: InvoiceResource = {
    ...INVOICE,
    version: 2,
    active_application_total: usd(10_700),
    outstanding_balance: usd(34_300),
  };
  // The charge was lowered meanwhile. The card shows the new amount in the row of that change.
  const CHANGED_CARD: LateChargeCard = {
    ...CARD,
    now: 1_250,
    stillOwed: 250,
    changes: [
      {
        kind: "REDUCTION",
        previous: 3_530,
        resulting: 1_250,
        at: "2026-10-24T02:00:00Z",
        by: "Test Manager",
        reasonCode: "WRONG_INVOICE",
        whatHappened: "Test reason",
        reason: "Payment recorded on the wrong Invoice",
      },
    ],
  };

  const settled = () =>
    act(async () => {
      await new Promise((done) => {
        setTimeout(done, 0);
      });
    });

  /** Presses the first button with these words, inside the open dialog when there is one. */
  const press = async (name: string) => {
    const place = screen.queryByRole("dialog") ?? document;
    const button = [...place.querySelectorAll("button")].find(
      (entry) => entry.textContent.trim() === name,
    );
    if (button !== undefined) fireEvent.click(button);
    await settled();
  };

  /** Each button on the page; the Back link names the page that the person came from. */
  const buttons = (): string[] =>
    [...document.querySelectorAll("button")].map((button) => {
      const name = button.textContent.trim();
      return `${name.startsWith("Back to") ? "Back" : name}${button.disabled ? " (off)" : ""}`;
    });

  const words = (which: string, says: string[], shown: string[]) =>
    `${which}, ${says.length === 0 ? "no sentence about it" : says.map((one) => `"${one}"`).join(" and ")}, buttons: ${shown.join(", ") || "none"}`;

  /** What the page shows, with its sentences from the top down. */
  const pageNow = () => {
    const text = document.body.textContent;
    return words(
      text.includes("$97.00 (")
        ? "the old Invoice"
        : text.includes("$107.00 (")
          ? "the new Invoice"
          : "no Invoice",
      SENTENCES.filter((sentence) => text.includes(sentence)).sort(
        (left, right) => text.indexOf(left) - text.indexOf(right),
      ),
      buttons(),
    );
  };

  /** "kept", or "lost": nothing has the focus, or a button that is off, which a browser drops. */
  const focusState = () => {
    const place = document.activeElement;
    if (place === null || place === document.body) return "lost";
    return place instanceof HTMLButtonElement && place.disabled
      ? "lost"
      : "kept";
  };

  it("TEST-FE-2955 (UX-42, UX-45) a late-payment change: after a conflict, and after a change that is saved, the old Invoice goes at once and is read again; when that read fails the page says so with Retry, the saved message stays above it, and nothing is sent again", async () => {
    const refused = (status: number, code: string) => () =>
      Promise.reject(new InvoiceClientError(status, code, false));
    const cases: {
      how: string;
      answer: () => Promise<void>;
      reading: string[];
      failed: string[];
      shown: string[];
    }[] = [
      {
        how: "refused with a 409",
        answer: refused(409, "CONFLICT"),
        reading: [LOADING_AGAIN],
        failed: [NOT_LOADED],
        shown: [SHOWN_AGAIN],
      },
      {
        how: "refused with a 412",
        answer: refused(412, "PRECONDITION_FAILED"),
        reading: [LOADING_AGAIN],
        failed: [NOT_LOADED],
        shown: [SHOWN_AGAIN],
      },
      {
        how: "saved",
        answer: () => Promise.resolve(),
        reading: [SAVED, LOADING],
        failed: [SAVED, FAILED],
        shown: [SAVED],
      },
    ];
    for (const { how, answer, reading, failed, shown } of cases) {
      cleanup();
      let held = false;
      let waiting: {
        resolve: (found: InvoiceResource) => void;
        reject: (reason: Error) => void;
      }[] = [];
      const settle = async (end: InvoiceResource | Error) => {
        for (const one of waiting)
          if (end instanceof Error) one.reject(end);
          else one.resolve(end);
        waiting = [];
        await settled();
      };
      const late = lateApi();
      late.lateCharge.mockImplementation(() =>
        Promise.resolve(held ? CHANGED_CARD : CARD),
      );
      late.reduceLateCharge.mockImplementation(answer);
      render(
        <InvoiceDetail
          api={{
            ...invoiceApi(),
            get: () =>
              held
                ? new Promise<InvoiceResource>((resolve, reject) => {
                    waiting.push({ resolve, reject });
                  })
                : Promise.resolve(INVOICE),
          }}
          capabilities={null}
          data={DATA}
          invoiceDocumentApi={{
            page: () => Promise.resolve("<p>The page</p>"),
            pdfUrl: () => "/test.pdf",
          }}
          invoiceId="inv-6"
          language="en"
          lateApi={late}
          onChanged={() => undefined}
          propertyId="property-1"
          today="2026-10-25"
        />,
      );
      await screen.findByRole("region", { name: "Late-payment charge" });
      await settled();
      const before = buttons();
      const sees = (moment: string, wanted: string) => {
        const where = `Late-payment change ${how}, ${moment}`;
        const found = pageNow();
        expect
          .soft(found, `${where}: expected ${wanted}; found ${found}`)
          .toBe(wanted);
        expect
          .soft(focusState(), `${where}: the focus must stay on the page`)
          .toBe("kept");
      };

      await press("Adjust charge");
      const dialog = within(screen.getByRole("dialog"));
      fireEvent.click(dialog.getByLabelText(/^Reduce/));
      fireEvent.change(dialog.getByLabelText("Reduced amount"), {
        target: { value: "12.50" },
      });
      fireEvent.change(dialog.getByLabelText(/^Reason/), {
        target: { value: "WRONG_INVOICE" },
      });
      fireEvent.change(dialog.getByLabelText(/^What happened/), {
        target: { value: "Test reason" },
      });
      held = true;
      await press("Save change");
      sees("the read after it runs", words("no Invoice", reading, ["Back"]));
      await settle(new Error("offline"));
      const notRead = words("no Invoice", failed, ["Back", "Retry"]);
      sees("and the read after it fails", notRead);
      await press("Retry");
      // Without Retry there is no read to wait for; the check above names that fault.
      if (waiting.length > 0) {
        sees(
          "the read after it fails, and Retry runs",
          words("no Invoice", reading, ["Back"]),
        );
        await settle(new Error("offline"));
        sees("the read after it fails, and Retry fails too", notRead);
        await press("Retry");
        await settle(CHANGED);
        sees(
          "the read after it fails, and then Retry works",
          words("the new Invoice", shown, before),
        );
        expect
          .soft(
            document.body.textContent.includes("$12.50"),
            `Late-payment change ${how}: the card must show the new charge of $12.50`,
          )
          .toBe(true);
      }
      expect
        .soft(
          late.reduceLateCharge.mock.calls.length,
          `Late-payment change ${how}: the times it was sent`,
        )
        .toBe(1);
    }

    // The Invoice is read again before its late-payment charge is. Until that second read ends the
    // page says that it loads, and shows no overdue line that names no charge.
    const OVERDUE_ONLY =
      "This Invoice is overdue. It became overdue on 06/10/2026, the day after its Due Date.";
    const CHARGE_FAILED = "The late-payment charge could not be loaded.";
    const chargeWords = (loading: boolean, overdueOnly: boolean) =>
      `${loading ? "a" : "no"} loading word, and ${overdueOnly ? `the line "${OVERDUE_ONLY}"` : "no overdue line that names no charge"}`;
    for (const { how, answer, shown } of cases)
      for (const end of ["works", "fails"] as const) {
        cleanup();
        let held = false;
        const waiting: {
          resolve: (found: LateChargeCard) => void;
          reject: (reason: Error) => void;
        }[] = [];
        const late = lateApi();
        late.lateCharge.mockImplementation(() =>
          held
            ? new Promise<LateChargeCard>((resolve, reject) => {
                waiting.push({ resolve, reject });
              })
            : Promise.resolve(CARD),
        );
        late.reduceLateCharge.mockImplementation(answer);
        render(
          <InvoiceDetail
            api={{
              ...invoiceApi(),
              get: () => Promise.resolve(held ? CHANGED : INVOICE),
            }}
            capabilities={null}
            data={DATA}
            invoiceDocumentApi={{
              page: () => Promise.resolve("<p>The page</p>"),
              pdfUrl: () => "/test.pdf",
            }}
            invoiceId="inv-6"
            language="en"
            lateApi={late}
            onChanged={() => undefined}
            propertyId="property-1"
            today="2026-10-25"
          />,
        );
        await screen.findByRole("region", { name: "Late-payment charge" });
        await settled();
        const before = buttons();
        await press("Adjust charge");
        const dialog = within(screen.getByRole("dialog"));
        fireEvent.click(dialog.getByLabelText(/^Reduce/));
        fireEvent.change(dialog.getByLabelText("Reduced amount"), {
          target: { value: "12.50" },
        });
        fireEvent.change(dialog.getByLabelText(/^Reason/), {
          target: { value: "WRONG_INVOICE" },
        });
        fireEvent.change(dialog.getByLabelText(/^What happened/), {
          target: { value: "Test reason" },
        });
        held = true;
        await press("Save change");
        const text = document.body.textContent;
        const found = chargeWords(
          text.includes("Loading"),
          text.includes(OVERDUE_ONLY),
        );
        const wanted = chargeWords(true, false);
        const where = `Late-payment change ${how}, the Invoice is read and the read of its charge`;
        expect
          .soft(found, `${where} runs: expected ${wanted}; found ${found}`)
          .toBe(wanted);

        for (const one of waiting)
          if (end === "works") one.resolve(CHANGED_CARD);
          else one.reject(new Error("offline"));
        await settled();
        // With no card there is no Adjust charge; the notice in its place has Retry.
        const wantedPage = words(
          "the new Invoice",
          shown,
          end === "works"
            ? before
            : before.map((name) => (name === "Adjust charge" ? "Retry" : name)),
        );
        expect
          .soft(
            pageNow(),
            `${where} ${end}: expected ${wantedPage}; found ${pageNow()}`,
          )
          .toBe(wantedPage);
        const about = end === "works" ? "$12.50" : CHARGE_FAILED;
        expect
          .soft(
            document.body.textContent.includes(about),
            `${where} ${end}: the page must show "${about}"`,
          )
          .toBe(true);
      }
  });
});
