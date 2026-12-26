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

  describe("A press with no clear answer, and the warning on the page (DL-421)", () => {
    // In the open window.
    const UNKNOWN =
      "We could not tell if this was saved. Press the button again: it is saved only once.";
    const REFUSED =
      "This was not saved. The app did not accept it. Check what you entered, or ask the Owner if you may do this.";
    const NOT_KNOWN =
      "It is not known if your change was saved. Press Cancel and check the Invoice before you try again.";
    // On the page.
    const PRESS_UNKNOWN = "It is not known if your change was saved.";
    const CHECK_IT =
      "This is the Invoice as it is now. Check it and its History before you try again.";
    const CHECK_BILL =
      "If it was saved, a new Draft is in the list of Invoices. To be sure, press Adjust and then Bill the missed amount: it is saved only once.";
    // On a void Invoice, which has no Adjust button (DL-423).
    const VOID_ADJUST =
      "This Invoice is void now, so it cannot be adjusted any more. Its History shows if the Adjustment was saved.";
    const VOID_BILL =
      "This Invoice is void now, so Adjust is not there. If the missed amount was billed, a new Draft is in the list of Invoices.";
    const LATE_UNKNOWN =
      "It is not known if the late-payment change was saved.";
    const PRESS_LATE =
      "To be sure, press Adjust charge and then Save change: it is saved only once.";
    const NOT_FOUND = "This Invoice was not found, or you may not see it.";
    const CHARGE_FAILED = "The late-payment charge could not be loaded.";
    const ADJUSTED = "Adjustment saved.";
    const VOIDED = "The Invoice is void.";
    /** The warnings, in the order that a message of this test names them. */
    const WARNINGS = [
      PRESS_UNKNOWN,
      CHECK_IT,
      CHECK_BILL,
      VOID_ADJUST,
      VOID_BILL,
      LATE_UNKNOWN,
      PRESS_LATE,
    ];
    const ON_PAGE = [
      ...SENTENCES,
      ...WARNINGS,
      NOT_FOUND,
      CHARGE_FAILED,
      ADJUSTED,
      VOIDED,
    ];

    /** What one press gets, and its words in a message of this test. */
    interface Answer {
      how: string;
      give: () => Promise<void>;
    }
    const error = (
      how: string,
      status: number | null,
      code: string,
      unclear = false,
    ): Answer => ({
      how,
      give: () => Promise.reject(new InvoiceClientError(status, code, unclear)),
    });
    const NO_ANSWER = error("no answer", null, "NETWORK", true);
    const NOT_READY = error("a 503", 503, "REQUEST_FAILED", true);
    const NEVER_SENT = error(
      "a press that is never sent",
      null,
      "CSRF_UNAVAILABLE",
    );
    const NO_RIGHT = error("a 403", 403, "FORBIDDEN");
    const INVALID = error("a 422", 422, "VALIDATION_ERROR");
    const REFUSALS = [
      NO_RIGHT,
      error("a 401", 401, "UNAUTHENTICATED"),
      error("a 404", 404, "NOT_FOUND"),
      INVALID,
    ];
    const CONFLICT = error("a 409", 409, "CONFLICT");
    const STALE = error("a 412", 412, "PRECONDITION_FAILED");
    const RUNNING: Answer = {
      how: "a press that still runs",
      give: () => new Promise<void>(() => undefined),
    };
    const GOES_THROUGH: Answer = {
      how: "saved",
      give: () => Promise.resolve(),
    };

    const REASON = "Test reason";
    // Nothing is paid, so the charge can be waived and the Invoice can be made Void.
    const UNPAID: InvoiceResource = {
      ...INVOICE,
      status: "UNPAID",
      active_application_total: usd(0),
      outstanding_balance: usd(45_000),
      lines: INVOICE.lines.map((line) => ({
        ...line,
        outstanding_balance: usd(45_000),
      })),
    };
    const UNPAID_CARD: LateChargeCard = {
      ...CARD,
      stillOwed: 3_530,
      paid: 0,
      paidBy: [],
    };
    const AS_IT_WAS = "the Invoice with the charge at $35.30";

    interface Save {
      name: string;
      command: "late" | "adjust" | "bill" | "void";
      /** The button on the page that opens the window. */
      opens: "Adjust charge" | "Adjust" | "Void";
      /** The button in the window that sends, and all its buttons beside Cancel. */
      send: string;
      buttons: string[];
      /** Those buttons after no clear answer, and while a second press runs. */
      again: string;
      running: string;
      fill: (dialog: HTMLElement, amount: string) => void;
      /** The two sentences on the page after no clear answer. */
      warning: [string, string];
    }
    const put = (
      dialog: HTMLElement,
      label: string | RegExp,
      value: string,
    ) => {
      fireEvent.change(within(dialog).getByLabelText(label), {
        target: { value },
      });
    };
    const choose = (dialog: HTMLElement, label: string | RegExp) => {
      fireEvent.click(
        within(dialog).getByLabelText(label, {
          selector: 'input[type="radio"]',
        }),
      );
    };
    const lateSave = (name: "Reduce" | "Waive"): Save => ({
      name,
      command: "late",
      opens: "Adjust charge",
      send: "Save change",
      buttons: ["Save change"],
      again: "Save change on",
      running: "Save change off",
      fill: (dialog, amount) => {
        choose(dialog, name === "Reduce" ? /^Reduce/ : /^Waive/);
        if (name === "Reduce") put(dialog, "Reduced amount", amount);
        put(dialog, /^Reason/, "WRONG_INVOICE");
        put(dialog, /^What happened/, REASON);
      },
      warning: [LATE_UNKNOWN, PRESS_LATE],
    });
    const REDUCE = lateSave("Reduce");
    const WAIVE = lateSave("Waive");
    const ADJUST: Save = {
      name: "Adjust",
      command: "adjust",
      opens: "Adjust",
      send: "Save Adjustment",
      buttons: ["Save Adjustment"],
      again: "Save Adjustment on",
      running: "Save Adjustment off",
      fill: (dialog, amount) => {
        choose(dialog, "Raise the amount");
        put(dialog, "Amount", amount);
        put(dialog, "Reason", REASON);
        put(dialog, "What approves it", "Test message");
      },
      warning: [PRESS_UNKNOWN, CHECK_IT],
    };
    const BILL: Save = {
      ...ADJUST,
      name: "Bill the missed amount",
      command: "bill",
      send: "Bill the missed amount",
      buttons: ["Save Adjustment", "Bill the missed amount"],
      again: "Save Adjustment off, Bill the missed amount on",
      running: "Save Adjustment off, Bill the missed amount off",
      warning: [PRESS_UNKNOWN, CHECK_BILL],
    };
    const VOID: Save = {
      name: "Void",
      command: "void",
      opens: "Void",
      send: "Void Invoice",
      buttons: ["Void Invoice"],
      again: "Void Invoice on",
      running: "Void Invoice off",
      fill: (dialog) => {
        put(dialog, "Reason", REASON);
      },
      warning: [PRESS_UNKNOWN, CHECK_IT],
    };

    const buttonNow = (dialog: Element, name: string) => {
      const found = [...dialog.querySelectorAll("button")].find(
        (entry) => entry.textContent.trim() === name,
      );
      return `${name} ${found === undefined ? "not there" : found.disabled ? "off" : "on"}`;
    };
    const fieldsNow = (dialog: Element) => {
      const fields = [
        ...dialog.querySelectorAll<
          HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
        >("input, select, textarea"),
      ];
      const locked = fields.filter(
        (field) =>
          field.disabled ||
          field.closest("fieldset[disabled]") !== null ||
          (!(field instanceof HTMLSelectElement) &&
            field.type !== "radio" &&
            field.readOnly),
      ).length;
      return locked === 0
        ? "open"
        : locked === fields.length
          ? "locked"
          : "partly locked";
    };
    /** The open window: its message, its buttons and its fields. */
    const windowNow = (save: Save) => {
      const dialog = screen.queryByRole("dialog");
      if (dialog === null) return "no window";
      const says = [...dialog.querySelectorAll('[role="alert"] p')]
        .map((entry) => `"${entry.textContent.trim()}"`)
        .join(" and ");
      return `${says === "" ? "no message" : says}, ${[...save.buttons, "Cancel"].map((name) => buttonNow(dialog, name)).join(", ")}, fields ${fieldsNow(dialog)}`;
    };
    const windowWith = (
      says: string | null,
      shown: string,
      fields: "open" | "locked",
      cancel: "on" | "off" = "on",
    ) =>
      `${says === null ? "no message" : `"${says}"`}, ${shown}, Cancel ${cancel}, fields ${fields}`;

    /** What the window of the late-payment charge has in its fields. */
    const valuesNow = () => {
      const dialog = screen.queryByRole("dialog");
      if (dialog === null) return "no window";
      const chosen = dialog
        .querySelector('input[type="radio"]:checked')
        ?.closest("label")?.textContent;
      return [
        chosen === undefined
          ? "nothing chosen"
          : chosen.trim().startsWith("Reduce")
            ? "Reduce"
            : "Waive",
        ...[
          ...dialog.querySelectorAll<
            HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
          >('input:not([type="radio"]), select, textarea'),
        ].map((field) => `"${field.value}"`),
      ].join(", ");
    };

    /** The hints beside Reduce and Waive in the window of the late-payment charge. */
    const hintsNow = () => {
      const dialog = screen.queryByRole("dialog");
      if (dialog === null) return "no window";
      const hints = [...dialog.querySelectorAll('input[type="radio"]')]
        .map((radio) =>
          (radio.closest("label")?.textContent ?? "")
            .trim()
            .replace(/^(Reduce|Waive)/, "")
            .trim(),
        )
        .filter((hint) => hint !== "");
      return hints.map((hint) => `"${hint}"`).join(" and ") || "none";
    };
    /** The hints of an open window, while nothing is paid on the charge. */
    const hintsAt = (charge: string) =>
      `"A smaller amount, more than $0.00 and less than ${charge}." and "The charge becomes $0.00. Nothing is owed."`;
    /** The facts at the top of that window, and whether it says that nothing is owed after Waive. */
    const factsNow = () => {
      const dialog = screen.queryByRole("dialog");
      if (dialog === null) return "no window";
      const fact = (name: string) =>
        [...dialog.querySelectorAll("dt")].find(
          (entry) => entry.textContent.trim() === name,
        )?.nextElementSibling?.textContent ?? "not there";
      return `Charge now ${fact("Charge now")}, Paid ${fact("Paid")}, the line that nothing is owed ${dialog.textContent.includes("The charge on INV260006 becomes $0.00. Nothing is owed.") ? "there" : "not there"}`;
    };

    /** The sentences of the page, from the top down, without those of an open window. Two warnings
     * may stand in either order; a message of this test names the late-payment one last. */
    const sentencesNow = () => {
      const page = document.createElement("div");
      page.innerHTML = document.body.innerHTML;
      page.querySelector('[role="dialog"]')?.remove();
      const text = page.textContent;
      const found: { at: number; sentence: string }[] = [];
      for (const sentence of ON_PAGE)
        for (
          let at = text.indexOf(sentence);
          at !== -1;
          at = text.indexOf(sentence, at + 1)
        )
          found.push({ at, sentence });
      const says = found
        .sort((left, right) => left.at - right.at)
        .map(({ sentence }) => sentence);
      if (!says.includes(PRESS_UNKNOWN) || !says.includes(LATE_UNKNOWN))
        return says;
      const both = WARNINGS.flatMap((one) =>
        says.filter((sentence) => sentence === one),
      );
      return says.map((sentence) =>
        WARNINGS.includes(sentence) ? (both.shift() ?? sentence) : sentence,
      );
    };
    const whichInvoice = () => {
      if (document.getElementById("inv-status") === null) return "no Invoice";
      const text = document.body.textContent;
      const owed = document
        .getElementById("inv-late")
        ?.closest("section")
        ?.querySelector("dd.tot")?.textContent;
      return `${
        text.includes(`Voided: ${REASON}`)
          ? "the void Invoice"
          : text.includes(`Adjusted: ${REASON}`)
            ? "the adjusted Invoice"
            : "the Invoice"
      } with ${owed === undefined ? "no charge" : `the charge at ${owed}`}`;
    };
    const pageSays = () => words(whichInvoice(), sentencesNow(), buttons());

    const close = async (how: "Cancel" | "Escape") => {
      if (how === "Cancel") {
        await press("Cancel");
        return;
      }
      fireEvent.keyDown(document, { key: "Escape" });
      await settled();
    };

    /**
     * What is wrong, one line for each fault; `report` makes one failure of them, with the first
     * six faults and the start of each long sentence.
     */
    let faults: string[] = [];
    beforeEach(() => {
      faults = [];
    });
    const check = (where: string, wanted: string, found: string) => {
      if (found === wanted) return;
      let fault = `${where}: expected ${wanted}; found ${found}`;
      for (const sentence of [...ON_PAGE, UNKNOWN, REFUSED, NOT_KNOWN])
        if (sentence.length > 60)
          fault = fault
            .split(`"${sentence}"`)
            .join(`"${sentence.slice(0, 55)}…"`);
      faults.push(fault);
    };
    const report = (part: string) => {
      const listed = faults.slice(0, 6).join("\n");
      const more =
        faults.length > 6 ? `\nand ${String(faults.length - 6)} more` : "";
      expect
        .soft(faults.length, `${part}, the faults:\n${listed}${more}\n`)
        .toBe(0);
      faults = [];
    };

    /**
     * The page of one Invoice, with a server that saves each key once. Its reads can be held, and
     * each press gets the answer of the test. `savedAtFirst`: a press that gets no answer is saved.
     */
    const openPage = async (savedAtFirst = false) => {
      cleanup();
      let invoiceNow = UNPAID;
      let cardNow = UNPAID_CARD;
      let chargeFails = false;
      let held = false;
      let reads = 0;
      let waiting: {
        resolve: (found: InvoiceResource) => void;
        reject: (reason: Error) => void;
      }[] = [];
      let answer = GOES_THROUGH;
      let linePaid = false;
      const recorded = new Set<unknown>();
      const sent: { command: Save["command"]; request: unknown[] }[] = [];

      const record = (command: Save["command"], request: unknown[]) => {
        const key = request.at(-1);
        if (recorded.has(key)) return;
        recorded.add(key);
        if (command === "late") {
          const amount = Number(request[1]);
          cardNow = {
            ...cardNow,
            now: amount,
            stillOwed: amount,
            changes: [
              ...cardNow.changes,
              {
                kind: "REDUCTION",
                previous: cardNow.now,
                resulting: amount,
                at: "2026-10-24T02:00:00Z",
                by: "Test Manager",
                reasonCode: "WRONG_INVOICE",
                whatHappened: REASON,
                reason: "Payment recorded on the wrong Invoice",
              },
            ],
          };
        } else if (command === "adjust") {
          invoiceNow = {
            ...invoiceNow,
            version: invoiceNow.version + 1,
            adjusted_total: usd(46_250),
            outstanding_balance: usd(46_250),
            lines: invoiceNow.lines.map((line) => ({
              ...line,
              adjusted_amount: usd(46_250),
              outstanding_balance: usd(46_250),
            })),
            adjustments: [
              { reason: REASON, occurred_at: "2026-10-25T03:00:00Z" },
            ],
          };
        } else if (command === "void") {
          invoiceNow = {
            ...invoiceNow,
            status: "VOID",
            version: invoiceNow.version + 1,
            outstanding_balance: usd(0),
            void_event: { reason: REASON, occurred_at: "2026-10-25T03:00:00Z" },
          };
        }
      };
      const receive = async (command: Save["command"], request: unknown[]) => {
        sent.push({ command, request });
        if (answer === GOES_THROUGH || (savedAtFirst && answer === NO_ANSWER))
          record(command, request);
        await answer.give();
      };
      const change =
        (command: Save["command"]) =>
        async (...request: unknown[]) => {
          await receive(command, request);
          return invoiceNow;
        };

      render(
        <InvoiceDetail
          api={{
            ...invoiceApi(),
            get: () => {
              reads += 1;
              return held
                ? new Promise<InvoiceResource>((resolve, reject) => {
                    waiting.push({ resolve, reject });
                  })
                : Promise.resolve(invoiceNow);
            },
            // Bill the missed amount shows after a raise that is refused on a fully paid line.
            adjust: (...request) =>
              linePaid
                ? Promise.reject(
                    new InvoiceClientError(
                      409,
                      "INVOICE_LINE_FULLY_PAID",
                      false,
                    ),
                  )
                : change("adjust")(...request),
            createWithItems: change("bill"),
            void: change("void"),
          }}
          capabilities={null}
          data={DATA}
          invoiceDocumentApi={{
            page: () => Promise.resolve("<p>The page</p>"),
            pdfUrl: () => "/test.pdf",
          }}
          invoiceId="inv-6"
          language="en"
          lateApi={{
            lateCharge: () =>
              chargeFails
                ? Promise.reject(new Error("offline"))
                : Promise.resolve(cardNow),
            reduceLateCharge: (...request) => receive("late", request),
          }}
          onChanged={() => undefined}
          propertyId="property-1"
          today="2026-10-25"
        />,
      );
      await screen.findByRole("region", { name: "Late-payment charge" });
      await settled();
      return {
        before: buttons(),
        sent,
        reads: () =>
          `${String(reads)} read${reads === 1 ? "" : "s"} of the Invoice`,
        reading: () => waiting.length > 0,
        hold: () => {
          held = true;
        },
        chargeReads: (end: "work" | "fail") => {
          chargeFails = end === "fail";
        },
        /** A payment of $10.00 on the late-payment charge comes in on the server. */
        pay: () => {
          cardNow = {
            ...cardNow,
            paid: 1_000,
            stillOwed: cardNow.now - 1_000,
            paidBy: CARD.paidBy,
          };
        },
        /** Another person makes the Invoice Void on the server. */
        makeVoid: () => {
          record("void", ["the key of another person"]);
        },
        /** The open reads end: they fail, they get this Invoice, or they get it as it is now. */
        settle: async (end?: InvoiceResource | Error) => {
          if (!(end instanceof Error)) held = false;
          for (const one of waiting)
            if (end instanceof Error) one.reject(end);
            else one.resolve(end ?? invoiceNow);
          waiting = [];
          await settled();
        },
        /** Presses the button in the window; fields that are open are filled in first. */
        send: async (save: Save, next: Answer, amount = "12.50") => {
          answer = next;
          linePaid = save.command === "bill";
          const dialog = screen.queryByRole("dialog");
          if (dialog === null) return;
          if (fieldsNow(dialog) === "open") save.fill(dialog, amount);
          if (buttonNow(dialog, save.send) === `${save.send} not there`)
            await press("Save Adjustment");
          await press(save.send);
        },
        /** One press of a save beside the first press of it. */
        request: (save: Save, index: number) => {
          const all = sent.filter(({ command }) => command === save.command);
          const first = all[0]?.request;
          const one = all[index]?.request;
          if (first === undefined || one === undefined) return "not sent";
          return `${one.at(-1) === first.at(-1) ? "the same key" : "another key"}, ${JSON.stringify(one.slice(0, -1)) === JSON.stringify(first.slice(0, -1)) ? "the same values" : "other values"}`;
        },
        /** The late-payment changes that the server saved, and the charge after them. */
        saved: () =>
          `${String(cardNow.changes.length)} saved change(s), the charge at $${(cardNow.now / 100).toFixed(2)}`,
      };
    };
    type Page = Awaited<ReturnType<typeof openPage>>;
    const SAME_REQUEST = "the same key, the same values";
    const namesOf = (presses: Answer[]) =>
      presses.map(({ how }) => how).join(" and then ");

    it("TEST-FE-2969 (UX-42, UX-45, DL-397) Reduce and Waive on the late-payment charge: after a press with no clear answer a later refusal says that it is not known, never that it was not saved, and turns the button off; the values are locked, and every later press sends them with the same key, also after Cancel, Escape or a conflict, and also when the charge is already at that amount; while they are locked no hint shows beside Reduce and Waive; the old Invoice goes at once and is read again, and the page says that it is not known if the change was saved; an answer at a first press says what it said", async () => {
      for (const save of [REDUCE, WAIVE]) {
        const { before } = await openPage();
        const amount = save === WAIVE ? "$0.00" : "$12.50";
        const lowered = `the Invoice with the charge at ${amount}`;
        // Nothing is left to lower after Waive, so with nothing unknown there is no Adjust charge.
        const after =
          save === WAIVE
            ? before.filter((name) => name !== "Adjust charge")
            : before;
        const fresh = windowWith(null, "Save change on", "open");
        const refused = windowWith(REFUSED, "Save change on", "open");
        const again = windowWith(UNKNOWN, save.again, "locked");
        const notKnown = windowWith(NOT_KNOWN, "Save change off", "locked");
        const typed =
          save === WAIVE
            ? `Waive, "WRONG_INVOICE", "${REASON}"`
            : `Reduce, "12.50", "WRONG_INVOICE", "${REASON}"`;

        const changed = words(AS_IT_WAS, [SHOWN_AGAIN], before);
        const unclear = words(AS_IT_WAS, save.warning, before);
        const done = words(lowered, [SAVED], after);
        type Row = [presses: Answer[], wanted: string];
        const nothingUnknown: Row[] = [
          ...[...REFUSALS, NEVER_SENT].map(
            (refusal): Row => [[refusal], refused],
          ),
          [[CONFLICT], changed],
          [[STALE], changed],
          [[INVALID, CONFLICT], changed],
          [[GOES_THROUGH], done],
        ];
        const oneUnclear: Row[] = [
          ...REFUSALS.map((refusal): Row => [[NO_ANSWER, refusal], notKnown]),
          [[NO_ANSWER], again],
          [[NOT_READY], again],
          [[NOT_READY, NO_RIGHT], notKnown],
          [[INVALID, NO_ANSWER, INVALID], notKnown],
          [[NO_ANSWER, NOT_READY], again],
          [[NO_ANSWER, NEVER_SENT], again],
          [[NO_ANSWER, NEVER_SENT, NO_RIGHT], notKnown],
          [[NO_ANSWER, CONFLICT], unclear],
          [[NO_ANSWER, STALE], unclear],
          [[NO_ANSWER, GOES_THROUGH], done],
        ];
        const tryRows = async (rows: Row[]) => {
          for (const [presses, wanted] of rows) {
            const where = `${save.name}, ${namesOf(presses)}`;
            const page = await openPage();
            await press(save.opens);
            for (const one of presses) await page.send(save, one);
            const shown = windowNow(save);
            check(where, wanted, shown === "no window" ? pageSays() : shown);
            const requests = new Set(
              page.sent.map((one) => JSON.stringify(one)),
            );
            check(
              `${where}, what was sent`,
              `${String(presses.length)} time(s), 1 different request(s)`,
              `${String(page.sent.length)} time(s), ${String(requests.size)} different request(s)`,
            );
          }
        };
        await tryRows(nothingUnknown);
        report(`${save.name}, an answer with nothing unknown before it`);

        if (save === REDUCE) {
          // The first press was saved. A lower amount would be a second change of the charge.
          const page = await openPage(true);
          await press(save.opens);
          await page.send(save, NO_ANSWER);
          await page.send(save, NO_RIGHT);
          await page.send(save, GOES_THROUGH, "5.00");
          check(
            "Reduce to $12.50, saved with no answer, then a 403, then $5.00 is tried in the same window",
            "1 saved change(s), the charge at $12.50",
            page.saved(),
          );
          report("Reduce, a second change of the charge");
        }

        await tryRows(oneUnclear);
        for (const presses of [[RUNNING], [NO_ANSWER, RUNNING]]) {
          const page = await openPage();
          await press(save.opens);
          for (const one of presses) await page.send(save, one);
          check(
            `${save.name}, ${namesOf(presses)}`,
            windowWith(
              presses.length === 1 ? null : UNKNOWN,
              save.running,
              "locked",
              "off",
            ),
            windowNow(save),
          );
          if (presses.length === 2)
            check(
              `${save.name}, ${namesOf(presses)}, the hints`,
              "none",
              hintsNow(),
            );
        }
        report(`${save.name}, no clear answer and what follows it`);

        const reading = words("no Invoice", [LATE_UNKNOWN, LOADING], ["Back"]);
        const failed = words(
          "no Invoice",
          [LATE_UNKNOWN, FAILED],
          ["Back", "Retry"],
        );
        const opensLocked = async (where: string) => {
          await press(save.opens);
          check(where, again, windowNow(save));
          check(`${where}, the fields`, typed, valuesNow());
          check(`${where}, the hints`, "none", hintsNow());
        };
        const opensEmpty = async (where: string, charge: string) => {
          await press(save.opens);
          check(where, fresh, windowNow(save));
          check(`${where}, the fields`, 'nothing chosen, "", ""', valuesNow());
          check(`${where}, the hints`, hintsAt(charge), hintsNow());
        };
        const cases: [
          presses: Answer[],
          how: "Cancel" | "Escape" | null,
          savedAtFirst: boolean,
        ][] = [
          // The charge that is read again is already at the amount of the kept press.
          [[NO_ANSWER], "Cancel", true],
          [[NO_ANSWER], "Escape", false],
          [[NO_ANSWER, NO_RIGHT], "Cancel", false],
          // A 409 closes the window by itself. It does not settle the first press.
          [[NO_ANSWER, CONFLICT], null, true],
          [[NO_ANSWER, CONFLICT], null, false],
        ];
        for (const [presses, how, savedAtFirst] of cases) {
          const where = `${save.name}, ${savedAtFirst ? "saved with " : ""}${namesOf(presses)}${how === null ? "" : `, then ${how}`}`;
          const page = await openPage(savedAtFirst);
          const sees = (moment: string, wanted: string) => {
            check(`${where}, ${moment}`, wanted, pageSays());
            check(`${where}, ${moment}, the focus`, "kept", focusState());
          };
          await press(save.opens);
          page.hold();
          for (const one of presses) await page.send(save, one);
          if (how !== null) await close(how);
          check(`${where}, the window`, "no window", windowNow(save));
          check(where, "2 reads of the Invoice", page.reads());
          sees("the read runs", reading);
          // With no read there is nothing to wait for; the checks above name that fault.
          if (page.reading()) {
            await page.settle(new Error("offline"));
            sees("the read fails", failed);
            await press("Retry");
            sees("the read fails, and Retry runs", reading);
            await page.settle(new Error("offline"));
            sees("the read fails, and Retry fails too", failed);
            await press("Retry");
          }
          await page.settle();
          const read = words(
            savedAtFirst ? lowered : AS_IT_WAS,
            save.warning,
            before,
          );
          sees("the Invoice is read", read);
          check(
            `${where}, the times it was sent`,
            String(presses.length),
            String(page.sent.length),
          );

          // The window opens again: a refusal, Cancel, and then a press that goes through.
          await opensLocked(`${where}, opened again`);
          await page.send(save, NO_RIGHT);
          check(
            `${where}, opened again and then a 403`,
            notKnown,
            windowNow(save),
          );
          check(
            `${where}, opened again, what was sent`,
            SAME_REQUEST,
            page.request(save, presses.length),
          );
          await close("Cancel");
          sees("opened again, a 403 and Cancel", read);
          await opensLocked(`${where}, opened a third time`);
          await page.send(save, GOES_THROUGH);
          check(
            `${where}, opened a third time, what was sent`,
            SAME_REQUEST,
            page.request(save, presses.length + 1),
          );
          check(`${where}, saved at last`, done, pageSays());
          check(
            `${where}, saved at last, on the server`,
            `1 saved change(s), the charge at ${amount}`,
            page.saved(),
          );
          if (save === WAIVE) continue;

          // The first change is settled, so the next one is a new one.
          await opensEmpty(
            `${where}, saved at last and opened once more`,
            amount,
          );
          await page.send(save, GOES_THROUGH, "5.00");
          check(
            `${where}, saved at last and opened once more, what was sent`,
            "another key, other values",
            page.request(save, presses.length + 2),
          );
          check(
            `${where}, saved at last and opened once more, on the server`,
            "2 saved change(s), the charge at $5.00",
            page.saved(),
          );
        }

        // The person may no longer see this Invoice.
        const ends: [string, InvoiceResource | Error][] = [
          ["a 403", new InvoiceClientError(403, "FORBIDDEN", false)],
          ["a 404", new InvoiceClientError(404, "NOT_FOUND", false)],
          [
            "an Invoice of another Property",
            { ...UNPAID, property_id: "property-2" },
          ],
        ];
        for (const [what, end] of ends) {
          const page = await openPage();
          await press(save.opens);
          await page.send(save, NO_ANSWER);
          page.hold();
          await close("Cancel");
          await page.settle(end);
          check(
            `${save.name}, no answer, then Cancel, and the read gets ${what}`,
            words("no Invoice", [LATE_UNKNOWN, NOT_FOUND], ["Back"]),
            pageSays(),
          );
        }

        // The Invoice is read, and only the read of its charge fails.
        const noCharge = `${save.name}, no answer, then Cancel, and only the read of the charge fails`;
        const page = await openPage();
        await press(save.opens);
        await page.send(save, NO_ANSWER);
        page.chargeReads("fail");
        await close("Cancel");
        const says = sentencesNow();
        check(
          noCharge,
          "the Invoice with no charge, the warning there, the notice about the charge there, Retry there",
          `${whichInvoice()}, the warning ${says.includes(LATE_UNKNOWN) ? "there" : "not there"}, the notice about the charge ${says.includes(CHARGE_FAILED) ? "there" : "not there"}, ${buttonNow(document.body, "Retry").replace(" on", " there")}`,
        );
        page.chargeReads("work");
        await press("Retry");
        check(`${noCharge}, and then Retry works`, unclear, pageSays());
        await opensLocked(`${noCharge}, then Retry works, opened again`);

        // Money came in on the charge meanwhile, so it cannot be waived any more.
        const paying = `${save.name}, no answer, then $10.00 is paid on the charge and Cancel, opened again`;
        const paid = await openPage();
        await press(save.opens);
        await paid.send(save, NO_ANSWER);
        paid.pay();
        await close("Cancel");
        await opensLocked(paying);
        check(
          `${paying}, the facts`,
          "Charge now $35.30, Paid $10.00, the line that nothing is owed not there",
          factsNow(),
        );
        await paid.send(save, INVALID);
        check(`${paying} and then a 422`, notKnown, windowNow(save));
        check(`${paying}, what was sent`, SAME_REQUEST, paid.request(save, 1));
        report(`${save.name}, the page and the window after the press`);

        // Nothing is unknown: the page stays as it is, and the window opens empty.
        const plain = `${save.name}, a 422, then Cancel`;
        const same = await openPage();
        await press(save.opens);
        await same.send(save, INVALID);
        await close("Cancel");
        check(plain, "1 read of the Invoice", same.reads());
        check(`${plain}, the page`, words(AS_IT_WAS, [], before), pageSays());
        await opensEmpty(`${plain}, opened again`, "$35.30");
        report(`${save.name}, a refusal with nothing unknown before it`);
      }
    });

    it("TEST-FE-2971 (UX-45, DL-397) while a press of Adjust, Bill the missed amount or the late-payment change is not known, the page says so whenever no window is open: after another window was opened and closed, after another change was saved or met a conflict, and while the Invoice is read again; two such presses have two warnings, and one that is settled leaves the other; on a void Invoice the warning about Adjust or Bill the missed amount says where to look and names no button to press; the sentence in the window stays while the next press runs; Adjustment saved stays above the read after it, also when that read fails", async () => {
      const LOWERED = "the Invoice with the charge at $12.50";
      const RAISED = "the adjusted Invoice with the charge at $35.30";
      /** One press with no clear answer, and Cancel. */
      const leave = async (page: Page, save: Save) => {
        await press(save.opens);
        await page.send(save, NO_ANSWER);
        await close("Cancel");
      };

      for (const kept of [ADJUST, BILL, REDUCE]) {
        const [warns] = kept.warning;
        const where = `${kept.name} not known`;
        // Issue and Delete Draft are only on a Draft, which has none of these three changes.
        for (const other of [VOID, ADJUST, REDUCE])
          for (const how of ["Cancel", "Escape"] as const) {
            const page = await openPage();
            await leave(page, kept);
            const wanted = words(AS_IT_WAS, kept.warning, page.before);
            if (other === VOID && how === "Cancel")
              check(where, wanted, pageSays());
            await press(other.opens);
            const behind = sentencesNow().map((sentence) => `"${sentence}"`);
            if (how === "Cancel")
              check(
                `${where}, ${other.opens} opened`,
                "a window, and behind it no sentence",
                `${screen.queryByRole("dialog") === null ? "no window" : "a window"}, and behind it ${behind.join(" and ") || "no sentence"}`,
              );
            await close(how);
            const closed = `${where}, ${other.opens} opened and closed${how === "Escape" ? " with Escape" : ""}`;
            check(closed, wanted, pageSays());
            check(`${closed}, the focus`, "kept", focusState());
          }
        report(`${where}, another window opened and closed`);

        // Another change is saved.
        const page = await openPage();
        await leave(page, kept);
        if (kept === REDUCE) {
          await press(ADJUST.opens);
          await page.send(ADJUST, GOES_THROUGH);
          check(
            `${where}, then an Adjustment is saved`,
            words(RAISED, [ADJUSTED, ...kept.warning], page.before),
            pageSays(),
          );
        } else {
          const saved = `${where}, then a late-payment change is saved`;
          await press(REDUCE.opens);
          page.hold();
          await page.send(REDUCE, GOES_THROUGH);
          check(
            `${saved}, the read runs`,
            words("no Invoice", [SAVED, warns, LOADING], ["Back"]),
            pageSays(),
          );
          await page.settle(new Error("offline"));
          check(
            `${saved}, the read fails`,
            words("no Invoice", [SAVED, warns, FAILED], ["Back", "Retry"]),
            pageSays(),
          );
          await press("Retry");
          await page.settle();
          check(
            `${saved}, the Invoice is read`,
            words(LOWERED, [SAVED, ...kept.warning], page.before),
            pageSays(),
          );
        }
        // A void Invoice has no Adjust button, so the warning there says where to look.
        const second =
          kept === ADJUST
            ? VOID_ADJUST
            : kept === BILL
              ? VOID_BILL
              : PRESS_LATE;
        const onVoid = (says: string[]) =>
          words("the void Invoice with the charge at $35.30", says, [
            "Back",
            "Print Invoice",
            "Adjust charge",
          ]);
        const madeVoid = `${where}, then the Invoice is made Void`;
        const voiding = await openPage();
        await leave(voiding, kept);
        await press(VOID.opens);
        await voiding.send(VOID, GOES_THROUGH);
        check(madeVoid, onVoid([VOIDED, warns, second]), pageSays());
        // It stays until the page is left.
        await press(REDUCE.opens);
        await close("Cancel");
        check(
          `${madeVoid}, Adjust charge opened and closed`,
          onVoid([warns, second]),
          pageSays(),
        );

        // Another person made it Void, which the read after Cancel finds.
        const foundVoid = `${where}, and the read after Cancel finds the Invoice void`;
        const found = await openPage();
        found.makeVoid();
        found.hold();
        await leave(found, kept);
        check(
          `${foundVoid}, the read runs`,
          words("no Invoice", [warns, LOADING], ["Back"]),
          pageSays(),
        );
        await found.settle();
        check(foundVoid, onVoid([warns, second]), pageSays());
        if (kept !== REDUCE) {
          await leave(found, REDUCE);
          check(
            `${foundVoid}, then a late-payment change not known`,
            onVoid([warns, second, ...REDUCE.warning]),
            pageSays(),
          );
        }

        // Another change meets a conflict.
        const conflict = `${where}, then Void meets a 412`;
        const stale = await openPage();
        await leave(stale, kept);
        await press(VOID.opens);
        stale.hold();
        await stale.send(VOID, STALE);
        check(
          `${conflict}, the read runs`,
          "the warning there",
          `the warning ${sentencesNow().includes(warns) ? "there" : "not there"}`,
        );
        await stale.settle();
        check(
          `${conflict}, the Invoice is read`,
          words(AS_IT_WAS, [SHOWN_AGAIN, ...kept.warning], stale.before),
          pageSays(),
        );
        report(`${where}, and then another change`);
      }

      // Two presses that are not known: each has its own warning and its own key.
      for (const first of [ADJUST, BILL]) {
        const where = `${first.name} and a late-payment change not known`;
        const page = await openPage();
        await leave(page, first);
        page.hold();
        await leave(page, REDUCE);
        check(
          `${where}, the read runs`,
          words(
            "no Invoice",
            [first.warning[0], LATE_UNKNOWN, LOADING],
            ["Back"],
          ),
          pageSays(),
        );
        await page.settle();
        check(
          where,
          words(AS_IT_WAS, [...first.warning, ...REDUCE.warning], page.before),
          pageSays(),
        );
        await press(REDUCE.opens);
        check(
          `${where}, Adjust charge opened`,
          windowWith(UNKNOWN, REDUCE.again, "locked"),
          windowNow(REDUCE),
        );
        await page.send(REDUCE, GOES_THROUGH);
        check(
          `${where}, the late-payment change pressed again`,
          SAME_REQUEST,
          page.request(REDUCE, 1),
        );
        check(
          `${where}, the late-payment change settled`,
          words(LOWERED, [SAVED, ...first.warning], page.before),
          pageSays(),
        );
        await press(first.opens);
        check(
          `${where}, the late-payment change settled, Adjust opened`,
          windowWith(UNKNOWN, first.again, "locked"),
          windowNow(first),
        );
        await page.send(first, NO_RIGHT);
        check(
          `${where}, the late-payment change settled, ${first.name} pressed again`,
          SAME_REQUEST,
          page.request(first, 1),
        );
      }

      const both = "Adjust and a late-payment change not known";
      const page = await openPage();
      await leave(page, ADJUST);
      await leave(page, REDUCE);
      await press(ADJUST.opens);
      await page.send(ADJUST, GOES_THROUGH);
      check(
        `${both}, the Adjustment settled`,
        words(RAISED, [ADJUSTED, ...REDUCE.warning], page.before),
        pageSays(),
      );
      await press(REDUCE.opens);
      await page.send(REDUCE, GOES_THROUGH);
      check(
        `${both}, both settled`,
        words(
          "the adjusted Invoice with the charge at $12.50",
          [SAVED],
          page.before,
        ),
        pageSays(),
      );
      await press(VOID.opens);
      await close("Cancel");
      check(
        `${both}, both settled, Void opened and closed`,
        "no warning",
        sentencesNow()
          .filter((sentence) => WARNINGS.includes(sentence))
          .join(" ") || "no warning",
      );

      // Void keeps no press: its warning goes when another window opens, and the other one stays.
      const voided = "A late-payment change and Void not known";
      const two = await openPage();
      await leave(two, REDUCE);
      await leave(two, VOID);
      check(
        voided,
        words(AS_IT_WAS, [...VOID.warning, ...REDUCE.warning], two.before),
        pageSays(),
      );
      await press(ADJUST.opens);
      await close("Cancel");
      check(
        `${voided}, Adjust opened and closed`,
        words(AS_IT_WAS, REDUCE.warning, two.before),
        pageSays(),
      );
      report("Two presses that are not known");

      for (const save of [ADJUST, BILL, VOID]) {
        const running = await openPage();
        await press(save.opens);
        await running.send(save, NO_ANSWER);
        await running.send(save, RUNNING);
        check(
          `${save.name}, no answer and then a press that still runs`,
          windowWith(UNKNOWN, save.running, "locked", "off"),
          windowNow(save),
        );
      }
      report("The sentence in the window while the next press runs");

      const adjusting = await openPage();
      await press(ADJUST.opens);
      await adjusting.send(ADJUST, NO_ANSWER);
      adjusting.hold();
      await adjusting.send(ADJUST, GOES_THROUGH);
      const saved = "Adjust, no answer and then saved";
      const savedReading = words("no Invoice", [ADJUSTED, LOADING], ["Back"]);
      check(`${saved}, the read runs`, savedReading, pageSays());
      await adjusting.settle(new Error("offline"));
      check(
        `${saved}, the read fails`,
        words("no Invoice", [ADJUSTED, FAILED], ["Back", "Retry"]),
        pageSays(),
      );
      await press("Retry");
      check(`${saved}, Retry runs`, savedReading, pageSays());
      await adjusting.settle();
      check(
        `${saved}, the Invoice is read`,
        words(RAISED, [ADJUSTED], adjusting.before),
        pageSays(),
      );
      report("Adjustment saved, and the read after it");
    });
  });
});
