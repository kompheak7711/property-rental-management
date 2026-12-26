import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { customerApi as customerClient } from "../customerClient";
import {
  type InvoiceApi,
  InvoiceClientError,
  type InvoicePage,
  type InvoiceResource,
} from "../invoiceClient";
import type { InvoicesData } from "../invoices/invoicesData";
import { leaseApi as leaseClient, type LeaseResource } from "../leaseClient";
import { hashForPage } from "../shell/navigation";
import { openPageInAddress } from "../shell/useHashPage";
import {
  type PayableItem,
  payProblem,
  paysOf,
  pickedTotal,
  planFor,
} from "./payFor";
import type {
  PaymentsApi,
  ReceiptView,
  ReceiveInput,
  ReceiveResult,
} from "./paymentsClient";
import { PaymentsPage } from "./PaymentsPage";
import {
  ReceivePayment,
  centsForRiel,
  nowText,
  receivedAt,
  rielFor,
} from "./ReceivePayment";
import { pyt } from "./text";

afterEach(() => {
  cleanup();
});

const LIM = "customer-lim";
const ITEMS: PayableItem[] = [
  {
    kind: "INVOICE",
    id: "inv-old",
    invoiceId: "inv-old",
    invoiceNumber: "INV260006",
    category: "RENT",
    dueDate: "2026-10-05",
    owed: 35_300,
  },
  {
    kind: "LATE_PAYMENT_CHARGE",
    id: "charge-1",
    invoiceId: "inv-old",
    invoiceNumber: "INV260006",
    category: null,
    dueDate: "2026-10-05",
    owed: 3_530,
  },
  {
    kind: "INVOICE",
    id: "inv-new",
    invoiceId: "inv-new",
    invoiceNumber: "INV260071",
    category: "UTILITIES",
    dueDate: "2026-11-05",
    owed: 4_700,
  },
];

const DATA: InvoicesData = {
  invoices: [],
  names: new Map([
    [LIM, "Lim Sophal"],
    ["customer-dara", "Dara Kim"],
  ]),
  phones: new Map([[LIM, "012 345 678"]]),
  leaseUnits: new Map(),
  customerUnits: new Map([
    [LIM, "U204"],
    ["customer-dara", "U101"],
  ]),
  customerLeases: new Map([
    [LIM, "lease-lim"],
    ["customer-dara", "lease-dara"],
  ]),
  capabilities: [],
};

const RESULT: ReceiveResult = {
  paymentId: "payment-1",
  receiptNumber: "RCP260045",
  currency: "USD",
  receivedMinor: 40_000,
  usdCents: 40_000,
  allocations: [
    { kind: "INVOICE", invoiceNumber: "INV260006", amount: 35_300 },
    { kind: "LATE_PAYMENT_CHARGE", invoiceNumber: "INV260006", amount: 3_530 },
    { kind: "INVOICE", invoiceNumber: "INV260071", amount: 1_170 },
  ],
  left: 0,
  credit: 0,
};

function api(overrides: Partial<PaymentsApi> = {}) {
  return {
    payable: vi.fn((_property: string, customer: string) =>
      Promise.resolve(customer === LIM ? ITEMS : []),
    ),
    methods: vi.fn(() =>
      Promise.resolve([
        { id: "method-aba", code: "ABA", displayName: "ABA PAY" },
        { id: "method-cash", code: "CASH", displayName: "Cash" },
      ]),
    ),
    khrRate: vi.fn(() => Promise.resolve({ rate: 4_083 })),
    receive: vi.fn(() => Promise.resolve(RESULT)),
    confirm: vi.fn(() => Promise.reject(new Error("not used"))),
    summary: vi.fn(() => Promise.reject(new Error("not used"))),
    receipt: vi.fn(() => Promise.reject(new Error("not used"))),
    reprint: vi.fn(() => Promise.resolve()),
    lateCharge: vi.fn(() => Promise.resolve(null)),
    reduceLateCharge: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
}

function show(paymentsApi: PaymentsApi, onSaved = vi.fn()) {
  render(
    <ReceivePayment
      api={paymentsApi}
      data={DATA}
      language="en"
      onSaved={onSaved}
      propertyId="property-1"
    />,
  );
  return onSaved;
}

async function choose(customer = LIM) {
  fireEvent.change(screen.getByLabelText(/^Customer/), {
    target: { value: customer },
  });
  // The Invoice number is in the pay-for list and, with a rate, in the riel rate card.
  if (customer === LIM) await screen.findAllByText("INV260071");
  else await screen.findByText(/has nothing unpaid/);
}

function type(id: string, value: string) {
  const field = document.getElementById(id);
  if (field === null) throw new Error(`no field ${id}`);
  fireEvent.change(field, { target: { value } });
}

function tickBox(index: number): HTMLInputElement {
  return document.querySelectorAll(".ui-pf-row input")[
    index
  ] as HTMLInputElement;
}

function rows() {
  return [...document.querySelectorAll(".ui-pf-row")].map((row) => ({
    text: row.textContent,
    ticked: row.querySelector("input")?.checked === true,
  }));
}

describe("What this money pays for", () => {
  it("TEST-FE-908 ticks the oldest Due Date first, a late-payment charge right after its own Invoice, and names what cannot be saved", () => {
    const auto = planFor(ITEMS, 40_000, null);
    expect(auto.rows.map((row) => [row.item.id, row.on, row.pays])).toEqual([
      ["inv-old", true, 35_300],
      ["charge-1", true, 3_530],
      ["inv-new", true, 1_170],
    ]);
    expect(auto.rest).toBe(0);
    expect(paysOf(auto)).toEqual({
      mode: "OLDEST_FIRST",
      targets: [
        { invoice_id: "inv-old", amount_usd_cents: 35_300 },
        { late_payment_charge_id: "charge-1", amount_usd_cents: 3_530 },
        { invoice_id: "inv-new", amount_usd_cents: 1_170 },
      ],
    });
    // Money that runs out stops before the newer Invoice; nothing is ticked before an amount.
    const short = planFor(ITEMS, 36_000, null);
    expect(short.rows.map((row) => row.on)).toEqual([true, true, false]);
    expect(paysOf(short).targets).toHaveLength(2);
    expect(planFor(ITEMS, null, null).rows.every((row) => !row.on)).toBe(true);
    // Money left after everything is a true overpayment, not an error.
    const over = planFor(ITEMS, 50_000, null);
    expect(over.rest).toBe(6_470);
    expect(payProblem(over, 50_000)).toBeNull();

    // Ticks the Customer named.
    const named = new Set(["inv-new"]);
    expect(pickedTotal(ITEMS, named)).toBe(4_700);
    const own = planFor(ITEMS, 4_700, named);
    expect(paysOf(own)).toEqual({
      mode: "NAMED",
      targets: [{ invoice_id: "inv-new", amount_usd_cents: 4_700 }],
    });
    expect(payProblem(own, 4_700)).toBeNull();
    expect(payProblem(planFor(ITEMS, 9_400, named), 9_400)).toEqual({
      kind: "more",
      rest: 4_700,
    });
    expect(payProblem(planFor(ITEMS, 100, new Set()), 100)).toEqual({
      kind: "pick",
    });
    expect(
      payProblem(
        planFor(ITEMS, 35_300, new Set(["inv-old", "charge-1"])),
        35_300,
      ),
    ).toEqual({ kind: "zero", item: ITEMS[1] });

    // Times and riel.
    expect(nowText(new Date("2026-10-25T07:05:00Z"))).toBe("25/10/2026, 14:05");
    expect(receivedAt("25/10/2026, 14:05")).toBe("2026-10-25T14:05:00+07:00");
    expect(receivedAt("31/02/2026, 14:05")).toBeNull();
    expect(receivedAt("25/10/2026 2pm")).toBeNull();
    expect(rielFor(1_001, 4_083)).toBe(40_871);
    expect(centsForRiel(40_871, 4_083)).toBe(1_001);
    expect(centsForRiel(40_872, 4_083)).toBeNull();
  });
});

describe("Receive payment", () => {
  it("TEST-FE-909 pays oldest first, confirms in a dialog, sends one command and shows the Receipt", async () => {
    const payments = api();
    const onSaved = show(payments);
    expect(screen.getByText("Choose the Customer first.")).toBeTruthy();
    await choose();
    expect(payments.payable).toHaveBeenCalledWith("property-1", LIM);
    expect(screen.getByText(/Enter the amount first/)).toBeTruthy();
    expect(rows().every((row) => !row.ticked)).toBe(true);
    expect(
      screen.getByText(/A late-payment charge is paid right after/),
    ).toBeTruthy();

    type("rp-amt", "400.00");
    expect(rows().map((row) => row.ticked)).toEqual([true, true, true]);
    expect(rows()[1]?.text).toContain("Late-payment charge");
    expect(rows()[1]?.text).toContain("on INV260006 · not an Invoice");
    expect(rows()[1]?.text).toContain("Pays $35.30");
    expect(rows()[2]?.text).toContain("Pays $11.70");
    expect(screen.getByText("All the money is used.")).toBeTruthy();
    type("rp-ref", "100245789");
    fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));

    const dialog = await screen.findByRole("dialog", {
      name: "Receive this payment?",
    });
    expect(within(dialog).getByText("Lim Sophal · U204")).toBeTruthy();
    expect(within(dialog).getByText("$400.00")).toBeTruthy();
    expect(
      within(dialog).getByText(/Late-payment charge on INV260006/),
    ).toBeTruthy();
    expect(within(dialog).getByText(/two separate records/)).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Receive payment" }),
    );

    await screen.findByText("Payment recorded");
    expect(
      screen.getByText(
        /\$400\.00 from Lim Sophal\. Receipt RCP260045 is ready\. It paid INV260006 \(\$353\.00\), Late-payment charge on INV260006 \(\$35\.30\), INV260071 \(\$11\.70\)\./,
      ),
    ).toBeTruthy();
    expect(onSaved).toHaveBeenCalled();
    const [, body, key] = vi.mocked(payments.receive).mock
      .calls[0] as unknown as [string, ReceiveInput, string];
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(body).toMatchObject({
      payer_customer_id: LIM,
      payment_method_id: "method-aba",
      evidence_reference: "100245789",
      payer_intent_memo: null,
      amount: { currency: "USD", minor_units: 40_000 },
      pays: {
        mode: "OLDEST_FIRST",
        targets: [
          { invoice_id: "inv-old", amount_usd_cents: 35_300 },
          { late_payment_charge_id: "charge-1", amount_usd_cents: 3_530 },
          { invoice_id: "inv-new", amount_usd_cents: 1_170 },
        ],
      },
    });
    expect(body.received_at).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+07:00$/,
    );
  });

  it("TEST-FE-2275 money above everything owed is said to become the Customer's Credit, before and after saving", async () => {
    const payments = api({
      receive: vi.fn(() =>
        Promise.resolve({ ...RESULT, usdCents: 48_530, credit: 5_000 }),
      ),
    });
    show(payments);
    await choose();
    type("rp-amt", "485.30");
    expect(
      screen.getByText("Left over: $50.00. It becomes the Customer's Credit."),
    ).toBeTruthy();
    type("rp-ref", "100245789");
    fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Left over")).toBeTruthy();
    expect(
      within(dialog).getByText(/It becomes the Customer's Credit\./),
    ).toBeTruthy();
    expect(within(dialog).queryByText(/Ask the Customer/)).toBeNull();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Receive payment" }),
    );
    await screen.findByText("Payment recorded");
    expect(
      screen.getByText(
        "$50.00 is now the Customer's Credit. It pays a later Invoice when staff use it, or the Customer may ask for it back any day.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Ask the Customer/)).toBeNull();
  });

  it("TEST-FE-2276 money that could not become Credit at once waits, and the old question to the Customer is shown", async () => {
    const payments = api({
      receive: vi.fn(() =>
        Promise.resolve({ ...RESULT, usdCents: 48_530, left: 5_000 }),
      ),
    });
    show(payments);
    await choose();
    type("rp-amt", "485.30");
    type("rp-ref", "100245789");
    fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Receive payment" }),
    );
    await screen.findByText("Payment recorded");
    expect(
      screen.getByText(
        "Left over: $50.00. Ask the Customer: keep it as Credit, or refund it.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/is now the Customer's Credit/)).toBeNull();
  });

  it("TEST-FE-910 a tick by hand sets the amount, sends named ticks, and money may not wait while something is owed", async () => {
    const payments = api();
    show(payments);
    await choose();
    type("rp-amt", "400.00");
    // Untick the newer Invoice: the amount becomes the ticked total.
    fireEvent.click(tickBox(2));
    expect((document.getElementById("rp-amt") as HTMLInputElement).value).toBe(
      "388.30",
    );
    expect(screen.getByText(/You changed the ticks/)).toBeTruthy();
    // Typing more afterwards keeps the ticks and leaves money while INV260071 is unpaid.
    type("rp-amt", "400.00");
    expect(
      screen.getByText("$11.70 is left. Tick another Invoice."),
    ).toBeTruthy();
    type("rp-ref", "100245789");
    fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
    expect(
      (
        await screen.findAllByText(
          "$11.70 is left and other Invoices are still unpaid. Tick another Invoice.",
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(payments.receive).not.toHaveBeenCalled();
    // Back to oldest first ticks them all again.
    fireEvent.click(
      screen.getByRole("button", { name: "Back to oldest first" }),
    );
    expect(rows().map((row) => row.ticked)).toEqual([true, true, true]);
    // Only the newer Invoice, as the Customer named it.
    for (const index of [0, 1]) fireEvent.click(tickBox(index));
    expect((document.getElementById("rp-amt") as HTMLInputElement).value).toBe(
      "47.00",
    );
    fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Receive payment" }),
    );
    await screen.findByText("Payment recorded");
    const body = (
      vi.mocked(payments.receive).mock.calls[0] as unknown as [
        string,
        ReceiveInput,
      ]
    )[1];
    expect(body.pays).toEqual({
      mode: "NAMED",
      targets: [{ invoice_id: "inv-new", amount_usd_cents: 4_700 }],
    });
  });

  it("TEST-FE-911 names each missing value, needs a reference except for cash, refuses a later time, and waits money from a Customer who owes nothing", async () => {
    const payments = api();
    show(payments);
    await waitFor(() => {
      expect(screen.getAllByRole("option", { name: "ABA PAY" })).toHaveLength(
        1,
      );
    });
    type("rp-when", "25/10/2099, 10:00");
    fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
    const summary = await screen.findByRole("alert");
    expect(
      within(summary).getByText("Fix 4 thing(s) before recording."),
    ).toBeTruthy();
    expect(within(summary).getByText("Choose who paid.")).toBeTruthy();
    expect(
      within(summary).getByText(/Enter the amount in dollars and cents/),
    ).toBeTruthy();
    expect(within(summary).getByText(/later than now/)).toBeTruthy();
    expect(
      within(summary).getByText("Enter the transaction number or reference."),
    ).toBeTruthy();
    type("rp-when", "today");
    fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
    expect(await screen.findAllByText(/Use day\/month\/year/)).not.toHaveLength(
      0,
    );

    // Cash has no reference field; the Customer owes nothing, so the money becomes Credit.
    fireEvent.change(screen.getByLabelText(/^Payment method/), {
      target: { value: "method-cash" },
    });
    expect(document.getElementById("rp-ref")).toBeNull();
    await choose("customer-dara");
    type("rp-amt", "194.40");
    type("rp-when", nowText(new Date(Date.now() - 3_600_000)));
    fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(
        "Nothing to pay yet. $194.40 becomes the Customer's Credit.",
      ),
    ).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Receive payment" }),
    );
    await screen.findByText("Payment recorded");
    const body = (
      vi.mocked(payments.receive).mock.calls[0] as unknown as [
        string,
        ReceiveInput,
      ]
    )[1];
    expect(body.evidence_reference).toBe("Cash received, Cash");
    expect(body.pays).toEqual({ mode: "OLDEST_FIRST", targets: [] });
  });

  it("TEST-FE-912 a change meanwhile reads the list again, and pressing again after no answer keeps the same key", async () => {
    const receive = vi
      .fn<PaymentsApi["receive"]>()
      .mockRejectedValueOnce(new InvoiceClientError(null, "NETWORK", true))
      .mockRejectedValueOnce(
        new InvoiceClientError(409, "RECEIVE_PAYMENT_CHANGED", false),
      )
      .mockResolvedValue(RESULT);
    const payments = api({ receive });
    show(payments);
    await choose();
    type("rp-amt", "400.00");
    type("rp-ref", "100245789");
    fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Receive payment" }),
    );
    expect(await within(dialog).findByText(/No answer came back/)).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Receive payment" }),
    );
    expect(await screen.findByText(/Invoices changed meanwhile/)).toBeTruthy();
    expect(receive.mock.calls[0]?.[2]).toBe(receive.mock.calls[1]?.[2]);
    expect(payments.payable).toHaveBeenCalledTimes(2);
    await screen.findAllByText("INV260071");
    fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Receive payment" }),
    );
    await screen.findByText("Payment recorded");
  });

  it("TEST-FE-913 riel counts at the app rate and is sent with its dollar value", async () => {
    const payments = api();
    show(payments);
    await choose();
    fireEvent.click(screen.getByRole("button", { name: /Riel/ }));
    await screen.findByText(/App rate \(rounded up\): 4,083 ៛ = \$1\.00/);
    type("rp-amt", "40872");
    type("rp-ref", "100245789");
    fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
    expect(
      (
        await screen.findAllByText(
          /40,872 ៛ is not an exact dollar amount\. Enter 40,871 ៛ \(\$10\.01\) or 40,912 ៛ \(\$10\.02\)/,
        )
      ).length,
    ).toBeGreaterThan(0);
    type("rp-amt", "40871");
    expect(screen.getByText(/Worth in US dollars: \$10\.01/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("40,871 ៛ ($10.01)")).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Receive payment" }),
    );
    await screen.findByText("Payment recorded");
    const body = (
      vi.mocked(payments.receive).mock.calls[0] as unknown as [
        string,
        ReceiveInput,
      ]
    )[1];
    expect(body.amount).toEqual({ currency: "KHR", minor_units: 40_871 });
    expect(body.usd_accounting_amount).toEqual({
      currency: "USD",
      minor_units: 1_001,
    });
    expect(body.pays.targets).toEqual([
      { invoice_id: "inv-old", amount_usd_cents: 1_001 },
    ]);
  });
});

describe("V1-058 R5d Receive payment from the late-payment card", () => {
  it("TEST-FE-925 opens with only the late-payment charge ticked and its amount, once", async () => {
    const payments = api();
    render(
      <ReceivePayment
        api={payments}
        data={DATA}
        initialCustomer={LIM}
        initialPick="charge-1"
        language="en"
        onSaved={vi.fn()}
        propertyId="property-1"
      />,
    );
    await screen.findAllByText("INV260071");
    expect(rows().map((row) => row.ticked)).toEqual([false, true, false]);
    expect((document.getElementById("rp-amt") as HTMLInputElement).value).toBe(
      "35.30",
    );
    // Another Customer and back again starts from oldest first.
    fireEvent.change(screen.getByLabelText(/^Customer/), {
      target: { value: "customer-dara" },
    });
    await screen.findByText(/has nothing unpaid/);
    await choose();
    type("rp-amt", "400.00");
    expect(rows().map((row) => row.ticked)).toEqual([true, true, true]);
  });
});

/** The buttons and links of one action row, in screen order, as "filled: <text>" or "plain: <text>". */
function actionRow(row: Element | null): string[] {
  if (row === null) throw new Error("no .ui-actions row found");
  return [...row.children].map(
    (element) =>
      `${element.classList.contains("primary") ? "filled" : "plain"}: ${element.textContent.trim()}`,
  );
}

describe("UX-10 Receive payment: the filled button is the last of its row", () => {
  it("TEST-FE-2777 (UX-10) the form row and the saved row put the filled button rightmost, after the plain buttons, in English and Khmer", async () => {
    for (const language of ["en", "km"] as const) {
      cleanup();
      render(
        <ReceivePayment
          api={api()}
          data={DATA}
          language={language}
          onSaved={vi.fn()}
          propertyId="property-1"
        />,
      );

      // The form state.
      const submit = document.querySelector('button[type="submit"]');
      const formRow = actionRow(submit?.closest(".ui-actions") ?? null);
      expect
        .soft(
          formRow,
          `Receive payment form row (${language}): the filled button must be last; found ${formRow.join(" | ")}`,
        )
        .toEqual([
          `plain: ${pyt(language, "clear")}`,
          `filled: ${pyt(language, "rp_submit")}`,
        ]);

      // Save one payment to reach the saved state.
      const customer = document.getElementById("rp-cust");
      if (customer === null) throw new Error("no field rp-cust");
      fireEvent.change(customer, { target: { value: LIM } });
      await screen.findAllByText("INV260071");
      type("rp-amt", "400.00");
      type("rp-ref", "100245789");
      if (!(submit instanceof HTMLButtonElement)) {
        throw new Error("no submit button in the form");
      }
      fireEvent.click(submit);
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(
        within(dialog).getByRole("button", {
          name: pyt(language, "rp_submit"),
        }),
      );
      const again = await screen.findByText(pyt(language, "done_again"));

      // The saved state.
      const savedRow = actionRow(again.closest(".ui-actions"));
      expect
        .soft(
          savedRow,
          `Receive payment saved row (${language}): the filled button must be last; found ${savedRow.join(" | ")}`,
        )
        .toEqual([
          `plain: ${pyt(language, "view_receipt")}`,
          `plain: ${pyt(language, "back")}`,
          `filled: ${pyt(language, "done_again")}`,
        ]);
    }
  });
});

/** The Method field: the form field whose label starts with "Payment method". */
function methodField(): HTMLElement {
  const field = [...document.querySelectorAll<HTMLElement>(".ui-field")].find(
    (element) => element.textContent.startsWith(pyt("en", "f_method")),
  );
  if (field === undefined) throw new Error("no Payment method field found");
  return field;
}

/** What the Method field shows: its list, the list's options, the failed notice and Retry. */
function methodState() {
  const field = methodField();
  const select = field.querySelector("select");
  return {
    list: select !== null,
    disabled: select?.disabled === true,
    options: [...field.querySelectorAll("option")].map((option) =>
      option.textContent.trim(),
    ),
    notice:
      field
        .querySelector(".ui-notice")
        ?.textContent.includes(pyt("en", "failed")) === true,
    retry: within(field).queryByRole("button", { name: pyt("en", "retry") }),
  };
}

/** The "Exchange rate for riel" card beside the form. */
function rateCard(): HTMLElement {
  const card = document.querySelector<HTMLElement>(
    'section[aria-labelledby="rp-fx"]',
  );
  if (card === null) throw new Error("no Exchange rate card found");
  return card;
}

function rateRetry(): HTMLElement | null {
  return within(rateCard()).queryByRole("button", {
    name: pyt("en", "retry"),
  });
}

describe("UX-45 Receive payment: a failed read says so and has Retry", () => {
  it("TEST-FE-2791 (UX-45) the Method list and the riel rate card say Loading while read, say a failed read failed with Retry, read again on Retry, and a real no-rate answer stays Not available", async () => {
    const loading = pyt("en", "loading");
    const failed = pyt("en", "failed");
    const none = pyt("en", "fx_none");
    let failMethods: (reason: Error) => void = () => undefined;
    let failRate: (reason: Error) => void = () => undefined;
    const methods = vi
      .fn<PaymentsApi["methods"]>()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            failMethods = reject;
          }),
      )
      .mockResolvedValue([
        { id: "method-aba", code: "ABA", displayName: "ABA PAY" },
        { id: "method-cash", code: "CASH", displayName: "Cash" },
      ]);
    const khrRate = vi
      .fn<PaymentsApi["khrRate"]>()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            failRate = reject;
          }),
      )
      .mockResolvedValue({ rate: 4_083 });
    show(api({ methods, khrRate }));
    await waitFor(() => {
      expect(khrRate).toHaveBeenCalledTimes(1);
    });

    // 1. While the methods are read, the Method list says so.
    const reading = methodState();
    expect
      .soft(
        { options: reading.options, disabled: reading.disabled },
        `Method field while the methods load: expected one disabled option "${loading}"; found ${String(reading.options.length)} option(s): ${reading.options.join(", ") || "none"}, list ${reading.disabled ? "disabled" : "not disabled"}`,
      )
      .toEqual({ options: [loading], disabled: true });

    // 2. Both reads fail.
    await act(async () => {
      failMethods(new Error("network"));
      failRate(new Error("network"));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(rateCard().textContent).not.toContain(loading);
    });
    const after = methodState();
    expect
      .soft(
        { list: after.list, notice: after.notice, retry: after.retry !== null },
        `Method field after the methods read failed: expected the notice "${failed}" with Retry and no list; found ${after.list ? `a list of ${String(after.options.length)} option(s)` : "no list"}, notice ${after.notice ? "yes" : "no"}, Retry ${after.retry === null ? "no" : "yes"}`,
      )
      .toEqual({ list: false, notice: true, retry: true });

    // 3. The rate card says the read failed, with Retry, and never "Not available".
    const cardText = rateCard().textContent;
    expect
      .soft(
        {
          failed: cardText.includes(failed),
          retry: rateRetry() !== null,
          none: cardText.includes(none),
        },
        `Exchange rate card after the rate read failed: expected the failed notice with Retry and not "${none}"; found "${cardText}"`,
      )
      .toEqual({ failed: true, retry: true, none: false });

    // 4. Retry reads again; the second reads answer.
    const methodRetry = after.retry;
    const cardRetry = rateRetry();
    if (methodRetry !== null && cardRetry !== null) {
      fireEvent.click(methodRetry);
      fireEvent.click(cardRetry);
      // A wait that ends without the answer leaves the check below to name what is missing.
      await waitFor(() => {
        expect(methodState().options).toEqual(["ABA PAY", "Cash"]);
        expect(rateCard().textContent).toContain("4,083 ៛ = $1.00");
      }).catch(() => undefined);
    }
    const again = methodState();
    const againText = rateCard().textContent;
    expect
      .soft(
        {
          calls: methods.mock.calls.length,
          options: again.options,
          rate: againText.includes("4,083 ៛ = $1.00"),
        },
        `After Retry: expected methods read 2 times, options ABA PAY, Cash, and "4,083 ៛ = $1.00" in the card; found ${String(methods.mock.calls.length)} read(s), options ${again.options.join(", ") || "none"}, "${againText}"`,
      )
      .toEqual({ calls: 2, options: ["ABA PAY", "Cash"], rate: true });

    // 5. A real "no rate now" answer stays "Not available", with no Retry.
    cleanup();
    show(api({ khrRate: vi.fn(() => Promise.resolve(null)) }));
    await waitFor(() => {
      expect(rateCard().textContent).not.toContain(loading);
    });
    const noRateText = rateCard().textContent;
    const noRateRetry = rateRetry() !== null;
    expect
      .soft(
        { none: noRateText.includes(none), retry: noRateRetry },
        `Exchange rate card on a real no-rate answer: expected "${none}" and no Retry; found "${noRateText}", Retry ${noRateRetry ? "yes" : "no"}`,
      )
      .toEqual({ none: true, retry: false });
  });
});

describe("DL-407 Receive payment: typed riel", () => {
  it("TEST-FE-2911 (DL-407) riel is whole riel and never read as more than was typed: 408,71 is refused with its message, and does not open the confirm step for 40,871 riel", async () => {
    const REFUSED = "Enter whole riel without decimals, for example 184263.";
    // 40,871 riel is exactly $10.01 at the app rate of 4,083.
    const forms: readonly (readonly [typed: string, good: boolean])[] = [
      ["40871", true],
      ["40,871", true],
      ["40.871", true],
      ["40 871", true],
      ["408,71", false],
      ["4,08,71", false],
      ["12,5", false],
      ["12.50", false],
      ["1,25,000", false],
      ["0", false],
    ];
    for (const [typed, good] of forms) {
      cleanup();
      show(api());
      await choose();
      fireEvent.click(screen.getByRole("button", { name: /Riel/ }));
      await screen.findByText(/App rate \(rounded up\): 4,083 ៛ = \$1\.00/);
      type("rp-amt", typed);
      type("rp-ref", "100245789");
      fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
      const dialog = screen.queryByRole("dialog");
      const message = document.getElementById("rp-amt-err")?.textContent ?? "";
      // The confirm step, and the message for riel that is no exact dollar amount, say the riel read.
      const read = /([\d,]+) ៛ (?:\(\$|is not an exact)/.exec(
        dialog?.textContent ?? message,
      )?.[1];
      const got =
        read !== undefined
          ? `read as ${read}`
          : message === REFUSED
            ? "refused"
            : `neither read nor refused (${message})`;
      const want = good ? "read as 40,871" : "refused";
      expect
        .soft(got, `Receive payment, riel "${typed}": ${got}, expected ${want}`)
        .toBe(want);
      expect
        .soft(
          dialog !== null,
          `Receive payment, riel "${typed}": the confirm step ${dialog === null ? "does not open" : "opens"}`,
        )
        .toBe(good);
    }
  });
});

/** The id of each field that a press can mark; its message is `<id>-err`. */
const FIELD_IDS = {
  amt: "rp-amt",
  method: "rp-method",
  when: "rp-when",
  ref: "rp-ref",
  payfor: "rp-pf-first",
} as const;
type MarkedField = keyof typeof FIELD_IDS;

/** What shows that a field is wrong: its red box, its message, its lines in the summary. */
interface Mark {
  marked: boolean;
  message: string | null;
  lines: string[];
}

function errorSummary(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".ui-notice.err");
}

function summaryLine(name: MarkedField): HTMLElement | undefined {
  return [...(errorSummary()?.querySelectorAll("a") ?? [])].find(
    (line) => line.getAttribute("href") === `#${FIELD_IDS[name]}`,
  );
}

function markOf(name: MarkedField): Mark {
  const id = FIELD_IDS[name];
  // "What this money pays for" is a group: the group is marked, not its first tick.
  const box =
    name === "payfor"
      ? document.querySelector("fieldset.ui-payfor")
      : document.getElementById(id);
  return {
    marked: box?.getAttribute("aria-invalid") === "true",
    message: document.getElementById(`${id}-err`)?.textContent.trim() ?? null,
    lines: [...(errorSummary()?.querySelectorAll("a") ?? [])]
      .filter((line) => line.getAttribute("href") === `#${id}`)
      .map((line) => line.textContent.trim()),
  };
}

function markWords({ marked, message, lines }: Mark): string {
  if (!marked && message === null && lines.length === 0)
    return "no mark, no message and no summary line";
  return [
    marked ? "the box marked" : "the box not marked",
    message === null
      ? "no message"
      : message === ""
        ? "an icon with no words"
        : `message "${message}"`,
    `${String(lines.length)} summary line(s)${lines.length === 0 ? "" : `: ${lines.map((line) => `"${line}"`).join(", ")}`}`,
  ].join(", ");
}

/** `message` null: the field has no mark. Else its box, message and one summary line say it. */
function expectMark(where: string, name: MarkedField, message: string | null) {
  const found = markOf(name);
  const wanted: Mark =
    message === null
      ? { marked: false, message: null, lines: [] }
      : { marked: true, message, lines: [message] };
  expect
    .soft(
      found,
      `Receive payment, ${where}: expected ${markWords(wanted)}; found ${markWords(found)}`,
    )
    .toEqual(wanted);
}

/** `count` 0: there is no summary. Else its heading counts the things to fix. */
function expectSummary(where: string, count: number) {
  const found = errorSummary()?.querySelector("b")?.textContent ?? "no summary";
  const wanted = count === 0 ? "no summary" : pyt("en", "err_sum", count);
  expect
    .soft(
      found,
      `Receive payment, ${where}: expected the summary "${wanted}"; found "${found}"`,
    )
    .toBe(wanted);
}

function focusWords(): string {
  const active = document.activeElement;
  if (active === null || active === document.body) return "nothing";
  if (active === errorSummary()) return "the summary";
  if (errorSummary()?.contains(active) === true)
    return `the summary line "${active.textContent.trim()}"`;
  return `the box ${active.id}`;
}

function expectFocus(where: string, wanted: string) {
  const found = focusWords();
  expect
    .soft(
      found,
      `Receive payment, ${where}: expected the focus on ${wanted}; found it on ${found}`,
    )
    .toBe(wanted);
}

/** Presses Receive payment on a form with something wrong: the summary shows and has the focus. */
async function pressRefused() {
  fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
  await waitFor(() => {
    expect(focusWords()).toBe("the summary");
  });
}

/** A new form with the Customer chosen and a reference typed. */
async function openForm(overrides: Partial<PaymentsApi> = {}) {
  cleanup();
  show(api(overrides));
  await choose();
  type("rp-ref", "100245789");
}

function chooseRiel() {
  fireEvent.click(screen.getByRole("button", { name: /Riel/ }));
}

async function rateShown() {
  await screen.findByText(/App rate \(rounded up\): 4,083 ៛ = \$1\.00/);
}

async function openRiel() {
  await openForm();
  chooseRiel();
  await rateShown();
}

/** A read that answers, or fails, only when the test says so. */
function lateRead<T>(value: T) {
  let resolve: (found: T) => void = () => undefined;
  let reject: (reason: Error) => void = () => undefined;
  const promise = new Promise<T>((done, failed) => {
    resolve = done;
    reject = failed;
  });
  return {
    read: () => promise,
    answer: async () => {
      await act(async () => {
        resolve(value);
        await promise;
      });
    },
    fail: async () => {
      await act(async () => {
        reject(new Error("network"));
        await promise.catch(() => undefined);
      });
    },
  };
}

const AMOUNT_WORDS = pyt("en", "err_amount");
const RIEL_WORDS = pyt("en", "err_amount_khr");
const REFERENCE_WORDS = pyt("en", "err_ref");
/** 40,872 riel at the app rate of 4,083 is between $10.01 and $10.02. */
const NOT_EXACT_WORDS = pyt(
  "en",
  "err_riel_grid",
  "40,872",
  "40,871",
  "$10.01",
  "40,912",
  "$10.02",
);

describe("UX-46 Receive payment: a mark goes when its field is put right", () => {
  it("TEST-FE-2917 (UX-46) after a refused press, a field that is put right loses its red box, its message and its summary line without a new press, and a field that is still wrong keeps true words: dollars, riel, the time, What this money pays for, and an amount filled by a tick", async () => {
    // 1. Dollars.
    await openForm();
    type("rp-amt", "35,0");
    await pressRefused();
    expectMark('dollars "35,0" at the press', "amt", AMOUNT_WORDS);
    type("rp-amt", "12.345");
    expectMark('dollars "35,0" then "12.345"', "amt", AMOUNT_WORDS);
    type("rp-amt", "35.00");
    expectMark('dollars "12.345" then "35.00"', "amt", null);
    expectSummary('dollars "12.345" then "35.00"', 0);

    // 2. Riel: 40,871 riel is exactly $10.01 at the app rate.
    await openRiel();
    type("rp-amt", "408,71");
    await pressRefused();
    expectMark('riel "408,71" at the press', "amt", RIEL_WORDS);
    type("rp-amt", "40871");
    expectMark('riel "408,71" then "40871"', "amt", null);
    expectSummary('riel "408,71" then "40871"', 0);

    await openRiel();
    type("rp-amt", "408,71");
    await pressRefused();
    type("rp-amt", "40872");
    expectMark('riel "408,71" then "40872"', "amt", NOT_EXACT_WORDS);
    type("rp-amt", "40871");
    expectMark('riel "40872" then "40871"', "amt", null);
    expectSummary('riel "40872" then "40871"', 0);

    // 3. The time.
    await openForm();
    type("rp-amt", "35.00");
    type("rp-when", "25/10/2099, 10:00");
    await pressRefused();
    expectMark("a later time at the press", "when", pyt("en", "err_future"));
    type("rp-when", "today");
    expectMark('a later time then "today"', "when", pyt("en", "err_when"));
    type("rp-when", nowText(new Date(Date.now() - 3_600_000)));
    expectMark('the time "today" then an hour ago', "when", null);
    expectSummary('the time "today" then an hour ago', 0);

    // 4. What this money pays for: money is left while INV260071 is not ticked.
    await openForm();
    type("rp-amt", "400.00");
    fireEvent.click(tickBox(2));
    type("rp-amt", "400.00");
    await pressRefused();
    expectMark(
      "$11.70 left at the press",
      "payfor",
      pyt("en", "pf_err_more", "$11.70"),
    );
    type("rp-amt", "390.00");
    expectMark(
      "$11.70 left then $1.70 left",
      "payfor",
      pyt("en", "pf_err_more", "$1.70"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: pyt("en", "pf_oldest") }),
    );
    expectMark('money left then "Back to oldest first"', "payfor", null);
    expectSummary('money left then "Back to oldest first"', 0);

    // 5. A tick fills the amount with the ticked total, in dollars and in riel.
    for (const currency of ["dollars", "riel"] as const) {
      const open = currency === "dollars" ? openForm : openRiel;

      await open();
      type("rp-amt", currency === "dollars" ? "35,0" : "408,71");
      await pressRefused();
      fireEvent.click(tickBox(2));
      const wrong = `${currency}, a wrong amount then a tick that fills it`;
      expectMark(wrong, "amt", null);
      expectSummary(wrong, 0);

      await open();
      // $400.00, in riel at the app rate of 4,083.
      const paid = currency === "dollars" ? "400.00" : "1633200";
      type("rp-amt", paid);
      fireEvent.click(tickBox(2));
      type("rp-amt", paid);
      await pressRefused();
      expectMark(
        `${currency}, $11.70 left at the press`,
        "payfor",
        pyt("en", "pf_err_more", "$11.70"),
      );
      fireEvent.click(tickBox(2));
      const left = `${currency}, money left then a tick that fills the amount`;
      expectMark(left, "payfor", null);
      expectSummary(left, 0);
    }

    // 6. Two wrong fields: each line goes with its own field, and the count follows.
    await openForm();
    type("rp-amt", "35,0");
    type("rp-ref", "");
    await pressRefused();
    expectSummary("amount and reference wrong at the press", 2);
    type("rp-ref", "100245790");
    expectMark("two wrong, the reference put right", "ref", null);
    expectMark("two wrong, the reference put right", "amt", AMOUNT_WORDS);
    expectSummary("two wrong, the reference put right", 1);
    type("rp-amt", "35.00");
    expectMark("two wrong, both put right", "amt", null);
    expectSummary("two wrong, both put right", 0);
  });

  it("TEST-FE-2919 (UX-46, UX-42) a mark also goes when another field, the riel rate or the Method list puts its field right, only a press sets a mark, and the focus is never lost when a summary line goes", async () => {
    const methodList = [
      { id: "method-aba", code: "ABA", displayName: "ABA PAY" },
      { id: "method-cash", code: "CASH", displayName: "Cash" },
    ];

    // 1. Cash needs no reference.
    await openForm();
    type("rp-amt", "35.00");
    type("rp-ref", "");
    await pressRefused();
    expectMark("no reference at the press", "ref", REFERENCE_WORDS);
    type("rp-method", "method-cash");
    expectMark("no reference then Cash", "ref", null);
    expectSummary("no reference then Cash", 0);

    // 2. The riel rate arrives after the press, with the focus on the line of the amount.
    // The reference is still wrong, so the summary stays and takes the focus.
    let rate = lateRead({ rate: 4_083 });
    await openForm({ khrRate: rate.read });
    chooseRiel();
    type("rp-amt", "40871");
    type("rp-ref", "");
    await pressRefused();
    summaryLine("amt")?.focus();
    await rate.answer();
    await rateShown();
    expectMark("the rate arrives, reference still wrong", "amt", null);
    expectMark(
      "the rate arrives, reference still wrong",
      "ref",
      REFERENCE_WORDS,
    );
    expectSummary("the rate arrives, reference still wrong", 1);
    expectFocus(
      "the rate arrives with the focus on the amount's line, reference still wrong",
      "the summary",
    );

    // 3. The same with nothing else wrong: the whole summary goes, and the box takes the focus.
    rate = lateRead({ rate: 4_083 });
    await openForm({ khrRate: rate.read });
    chooseRiel();
    type("rp-amt", "40871");
    await pressRefused();
    summaryLine("amt")?.focus();
    await rate.answer();
    await rateShown();
    expectMark("the rate arrives, nothing else wrong", "amt", null);
    expectSummary("the rate arrives, nothing else wrong", 0);
    expectFocus(
      "the rate arrives with the focus on the amount's line, nothing else wrong",
      "the box rp-amt",
    );

    // 4. The Method list arrives after the press, with the focus on the summary itself. Until
    // then there is no reference field, so the reference is not wrong at the press.
    const methods = lateRead(methodList);
    cleanup();
    show(api({ methods: methods.read }));
    await choose();
    type("rp-amt", "35.00");
    await pressRefused();
    expectMark(
      "no Method list at the press",
      "method",
      pyt("en", "err_method"),
    );
    await methods.answer();
    await screen.findByRole("option", { name: "ABA PAY" });
    expectMark("the Method list arrives", "method", null);
    expectSummary("the Method list arrives", 0);
    expectFocus(
      "the Method list arrives with the focus on the summary",
      "the box rp-method",
    );

    // 5. Another currency empties the amount and the ticks.
    await openForm();
    type("rp-amt", "35,0");
    await pressRefused();
    chooseRiel();
    expectMark("a wrong dollar amount then Riel", "amt", RIEL_WORDS);
    await openForm();
    type("rp-amt", "400.00");
    fireEvent.click(tickBox(2));
    type("rp-amt", "400.00");
    await pressRefused();
    chooseRiel();
    expectMark("money left then Riel", "payfor", null);
    expectMark("money left then Riel", "amt", null);
    expectSummary("money left then Riel", 0);

    // 6. A mark comes back only at the next press.
    await openForm();
    type("rp-amt", "35,0");
    await pressRefused();
    type("rp-amt", "35.00");
    type("rp-amt", "35.");
    expectMark('dollars "35.00" then "35.", no new press', "amt", null);
    await pressRefused();
    expectMark('dollars "35." at the next press', "amt", AMOUNT_WORDS);

    // 7. A field that was right at the press gets no mark when it is made wrong after it.
    await openForm();
    type("rp-amt", "35.00");
    type("rp-ref", "");
    await pressRefused();
    type("rp-amt", "35,0");
    expectMark('dollars "35.00" at the press then "35,0"', "amt", null);
    expectMark(
      'dollars "35.00" at the press then "35,0"',
      "ref",
      REFERENCE_WORDS,
    );

    // 8. The focus stays in the box being typed in, and the box is not drawn anew.
    await openForm();
    type("rp-amt", "35,0");
    await pressRefused();
    const box = document.getElementById("rp-amt");
    box?.focus();
    type("rp-amt", "35.00");
    expectFocus("typing the right amount in its box", "the box rp-amt");
    expect
      .soft(
        document.getElementById("rp-amt") === box,
        "Receive payment, typing the right amount in its box: expected the same box; found a new one",
      )
      .toBe(true);
  });
});

const RATE_LOADING =
  "The riel rate is still loading. Wait until it has loaded, then press Receive payment again.";
const RATE_FAILED =
  'The riel rate could not be loaded. Press Retry in "Exchange rate for riel", then press Receive payment again.';
const LIST_LOADING =
  "The list of what this Customer owes is still loading. Wait until it has loaded, then press Receive payment again.";
const LIST_FAILED =
  'The list of what this Customer owes could not be loaded. Press Retry in "What this money pays for", then press Receive payment again.';

/** Lets the answers that are ready, and the focus after a press, reach the screen. */
async function settle() {
  await act(async () => {
    await new Promise((done) => {
      setTimeout(done, 0);
    });
  });
}

/** One press on Receive payment. It does not wait for a summary, which may not come. */
async function pressOnce() {
  fireEvent.click(screen.getByRole("button", { name: /Receive payment/ }));
  await settle();
}

/** A new form with a Customer and a reference, that does not wait for the rate or the list. */
async function openUnread(overrides: Partial<PaymentsApi>, customer = LIM) {
  cleanup();
  const payments = api(overrides);
  show(payments);
  type("rp-cust", customer);
  await screen.findByRole("option", { name: "ABA PAY" });
  await settle();
  type("rp-ref", "100245789");
  return payments;
}

function payForGroup(): HTMLElement {
  const group = document.querySelector<HTMLElement>("fieldset.ui-payfor");
  if (group === null) throw new Error("no What this money pays for group");
  return group;
}

/** Presses Retry in one part of the form. */
async function retryIn(part: HTMLElement) {
  fireEvent.click(
    within(part).getByRole("button", { name: pyt("en", "retry") }),
  );
  await settle();
}

/** The confirm step is open or not, and no payment was sent. */
function expectConfirm(
  where: string,
  payments: ReturnType<typeof api>,
  open: boolean,
) {
  const found = {
    open: screen.queryByRole("dialog") !== null,
    sent: vi.mocked(payments.receive).mock.calls.length,
  };
  expect
    .soft(
      found,
      `Receive payment, ${where}: expected the confirm step ${open ? "open" : "closed"} and 0 payments sent; found it ${found.open ? "open" : "closed"} and ${String(found.sent)} sent`,
    )
    .toEqual({ open, sent: 0 });
}

/** The focus is on the group "What this money pays for" itself, or anywhere in it. */
function expectFocusOnList(where: string, itself: boolean) {
  const group = payForGroup();
  const active = document.activeElement;
  const right = itself ? active === group : group.contains(active);
  expect
    .soft(
      right,
      `Receive payment, ${where}: expected the focus ${itself ? "on" : "in"} the group "What this money pays for"; found it on ${focusWords()}`,
    )
    .toBe(true);
}

describe("UX-45 Receive payment: a press while the riel rate or the list is not there", () => {
  it("TEST-FE-2923 (UX-45, UX-46) a press while the riel rate or the list of what is owed is still loading, or could not be loaded, marks its field and says so, the message follows the read and goes when it answers, and nothing is confirmed or sent without a new press", async () => {
    // 1. The rate is being read: right riel is not called wrong.
    let rate = lateRead({ rate: 4_083 });
    let payments = await openUnread({ khrRate: rate.read });
    chooseRiel();
    type("rp-amt", "40871");
    await pressOnce();
    let where = 'riel "40871" while the rate is read';
    expectMark(where, "amt", RATE_LOADING);
    expectSummary(where, 1);
    expectFocus(where, "the summary");
    expectConfirm(where, payments, false);
    await rate.answer();
    await settle();
    where = 'riel "40871", the rate arrives';
    expectMark(where, "amt", null);
    expectSummary(where, 0);
    expectConfirm(where, payments, false);
    await pressOnce();
    expectConfirm(`${where}, a new press`, payments, true);

    // 2. Riel that is no exact dollar amount: that shows when the rate is there.
    rate = lateRead({ rate: 4_083 });
    payments = await openUnread({ khrRate: rate.read });
    chooseRiel();
    type("rp-amt", "40872");
    await pressOnce();
    expectMark('riel "40872" while the rate is read', "amt", RATE_LOADING);
    await rate.answer();
    await settle();
    where = 'riel "40872", the rate arrives';
    expectMark(where, "amt", NOT_EXACT_WORDS);
    expectSummary(where, 1);
    expectConfirm(where, payments, false);

    // 3. A wrong or empty riel amount comes before the missing rate.
    for (const typed of ["408,71", ""]) {
      rate = lateRead({ rate: 4_083 });
      await openUnread({ khrRate: rate.read });
      chooseRiel();
      type("rp-amt", typed);
      await pressOnce();
      expectMark(`riel "${typed}" while the rate is read`, "amt", RIEL_WORDS);
      await rate.fail();
      await settle();
      expectMark(`riel "${typed}", the rate read fails`, "amt", RIEL_WORDS);
      type("rp-amt", "40871");
      expectMark(
        `riel "${typed}" then "40871" after the rate read failed`,
        "amt",
        RATE_FAILED,
      );
    }

    // 4. The rate read fails after the press; Retry reads it again.
    rate = lateRead({ rate: 4_083 });
    const second = lateRead({ rate: 4_083 });
    payments = await openUnread({
      khrRate: vi
        .fn<PaymentsApi["khrRate"]>()
        .mockImplementationOnce(rate.read)
        .mockImplementation(second.read),
    });
    chooseRiel();
    type("rp-amt", "40871");
    await pressOnce();
    await rate.fail();
    await settle();
    where = 'riel "40871", the rate read fails after the press';
    expectMark(where, "amt", RATE_FAILED);
    await pressOnce();
    where = 'riel "40871", a press after the rate read failed';
    expectMark(where, "amt", RATE_FAILED);
    expectSummary(where, 1);
    expectConfirm(where, payments, false);
    await retryIn(rateCard());
    expectMark('riel "40871", Retry of the rate', "amt", RATE_LOADING);
    await second.answer();
    await settle();
    where = 'riel "40871", the rate arrives after Retry';
    expectMark(where, "amt", null);
    expectSummary(where, 0);
    expectConfirm(where, payments, false);

    // 5. Dollars need no rate. Another currency takes the words of the rate away.
    rate = lateRead({ rate: 4_083 });
    payments = await openUnread({ khrRate: rate.read });
    type("rp-amt", "400.00");
    await pressOnce();
    expectConfirm("dollars while the rate is read", payments, true);

    rate = lateRead({ rate: 4_083 });
    payments = await openUnread({ khrRate: rate.read });
    await rate.fail();
    await settle();
    type("rp-amt", "400.00");
    await pressOnce();
    expectConfirm("dollars after the rate read failed", payments, true);

    rate = lateRead({ rate: 4_083 });
    await openUnread({ khrRate: rate.read });
    chooseRiel();
    type("rp-amt", "40871");
    await pressOnce();
    fireEvent.click(screen.getByRole("button", { name: /US dollar/ }));
    expectMark(
      'riel "40871" while the rate is read, then US dollar',
      "amt",
      AMOUNT_WORDS,
    );

    // 6. The list is being read.
    let list = lateRead(ITEMS);
    payments = await openUnread({ payable: list.read });
    type("rp-amt", "400.00");
    await pressOnce();
    where = "a press while the list is read";
    expectMark(where, "payfor", LIST_LOADING);
    expectSummary(where, 1);
    expectFocus(where, "the summary");
    expectConfirm(where, payments, false);
    await list.answer();
    await settle();
    where = "the list arrives";
    expectMark(where, "payfor", null);
    expectSummary(where, 0);
    expectConfirm(where, payments, false);
    await pressOnce();
    expectConfirm(`${where}, a new press`, payments, true);

    // 7. The list read fails after the press; Retry reads it again.
    list = lateRead(ITEMS);
    let again = lateRead(ITEMS);
    payments = await openUnread({
      payable: vi
        .fn<PaymentsApi["payable"]>()
        .mockImplementationOnce(list.read)
        .mockImplementation(again.read),
    });
    type("rp-amt", "400.00");
    await pressOnce();
    await list.fail();
    await settle();
    expectMark("the list read fails after the press", "payfor", LIST_FAILED);
    await pressOnce();
    where = "a press after the list read failed";
    expectMark(where, "payfor", LIST_FAILED);
    expectSummary(where, 1);
    expectConfirm(where, payments, false);
    await retryIn(payForGroup());
    expectMark("Retry of the list", "payfor", LIST_LOADING);
    await again.answer();
    await settle();
    where = "the list arrives after Retry";
    expectMark(where, "payfor", null);
    expectSummary(where, 0);
    expectConfirm(where, payments, false);
    await pressOnce();
    expectConfirm(`${where}, a new press`, payments, true);

    // 8. The other fields are checked at the same press, and only the list's mark goes.
    list = lateRead(ITEMS);
    payments = await openUnread({ payable: list.read });
    type("rp-ref", "");
    await pressOnce();
    where = "no amount and no reference while the list is read";
    expectMark(where, "amt", AMOUNT_WORDS);
    expectMark(where, "ref", REFERENCE_WORDS);
    expectMark(where, "payfor", LIST_LOADING);
    expectSummary(where, 3);
    await list.answer();
    await settle();
    where = "no amount and no reference, the list arrives";
    expectMark(where, "amt", AMOUNT_WORDS);
    expectMark(where, "ref", REFERENCE_WORDS);
    expectMark(where, "payfor", null);
    expectSummary(where, 2);
    expectConfirm(where, payments, false);

    // 9. Both are being read: each mark goes with its own read.
    rate = lateRead({ rate: 4_083 });
    list = lateRead(ITEMS);
    payments = await openUnread({ khrRate: rate.read, payable: list.read });
    chooseRiel();
    type("rp-amt", "40871");
    await pressOnce();
    where = "riel while the rate and the list are read";
    expectMark(where, "amt", RATE_LOADING);
    expectMark(where, "payfor", LIST_LOADING);
    expectSummary(where, 2);
    await rate.answer();
    await settle();
    where = "riel, the rate arrives before the list";
    expectMark(where, "amt", null);
    expectMark(where, "payfor", LIST_LOADING);
    expectSummary(where, 1);
    expectConfirm(where, payments, false);

    // 10. No Customer: no list is read, so the list is not marked. Another Customer clears the
    // marks. Another currency does not: the list is still being read.
    list = lateRead(ITEMS);
    await openUnread({ payable: list.read }, "");
    await pressOnce();
    expectMark("no Customer chosen", "payfor", null);
    type("rp-cust", LIM);
    type("rp-amt", "400.00");
    type("rp-ref", "100245789");
    await pressOnce();
    chooseRiel();
    where = "a press while the list is read, then Riel";
    expectMark(where, "payfor", LIST_LOADING);
    expectMark(where, "amt", null);
    type("rp-cust", "customer-dara");
    where = "a press while the list is read, then another Customer";
    expectMark(where, "payfor", null);
    expectSummary(where, 0);

    // 11. The list is read again with ticks set by hand, and they leave money: true words follow.
    const form = (paymentsApi: PaymentsApi) => (
      <ReceivePayment
        api={paymentsApi}
        data={DATA}
        language="en"
        onSaved={vi.fn()}
        propertyId="property-1"
      />
    );
    cleanup();
    const view = render(form(api()));
    await choose();
    type("rp-ref", "100245789");
    type("rp-amt", "400.00");
    fireEvent.click(tickBox(2));
    type("rp-amt", "400.00");
    again = lateRead(ITEMS);
    payments = api({ payable: again.read });
    view.rerender(form(payments));
    await settle();
    await pressOnce();
    expectMark(
      "$11.70 left while the list is read again",
      "payfor",
      LIST_LOADING,
    );
    await again.answer();
    await settle();
    where = "$11.70 left, the list arrives again";
    expectMark(where, "payfor", pyt("en", "pf_err_more", "$11.70"));
    expectSummary(where, 1);
    expectConfirm(where, payments, false);

    // 12. The line of the list leads to its group, and the focus is not lost when the list
    // arrives, also for a Customer who owes nothing.
    for (const [customer, owed] of [
      [LIM, ITEMS],
      ["customer-dara", []],
    ] as const) {
      const who = owed.length === 0 ? "nothing owed" : "something owed";

      list = lateRead<PayableItem[]>([...owed]);
      await openUnread({ payable: list.read }, customer);
      type("rp-amt", "400.00");
      await pressOnce();
      const line = summaryLine("payfor");
      if (line !== undefined) fireEvent.click(line);
      expectFocusOnList(`${who}, a press on the line of the list`, true);
      await list.answer();
      await settle();
      expectFocusOnList(`${who}, the list arrives after that press`, false);

      list = lateRead<PayableItem[]>([...owed]);
      await openUnread({ payable: list.read }, customer);
      type("rp-amt", "400.00");
      await pressOnce();
      summaryLine("payfor")?.focus();
      await list.answer();
      await settle();
      expectFocusOnList(
        `${who}, the list arrives with the focus on its line`,
        false,
      );
      expectSummary(`${who}, the list arrives with the focus on its line`, 0);
    }

    // The line of a failed list leads to the group too.
    list = lateRead(ITEMS);
    await openUnread({ payable: list.read });
    type("rp-amt", "400.00");
    await list.fail();
    await settle();
    await pressOnce();
    const failedLine = summaryLine("payfor");
    if (failedLine !== undefined) fireEvent.click(failedLine);
    expectFocusOnList("a press on the line of the failed list", true);
  });
});

const CUSTOMERS_OLD =
  "The list of Customers could not be loaded again, so it may be old.";
const SAVED_CUSTOMERS_OLD =
  "This payment is saved. Do not record it again. The list of Customers could not be loaded again, so it may be old.";
const RECORDED = '"Payment recorded" with RCP260045';
const FIRST_READ_FAILED = `"${pyt("en", "failed")} ${pyt("en", "retry")}"`;

/** A guest with no Lease: Receive payment lists the guest only while an Invoice is unpaid. */
const GUEST = "customer-guest";
const GUEST_ITEMS: PayableItem[] = [
  {
    kind: "INVOICE",
    id: "inv-guest",
    invoiceId: "inv-guest",
    invoiceNumber: "INV260088",
    category: "SHORT_STAY",
    dueDate: "2026-11-05",
    owed: 12_000,
  },
];
const GUEST_RESULT: ReceiveResult = {
  ...RESULT,
  receivedMinor: 12_000,
  usdCents: 12_000,
  allocations: [
    { kind: "INVOICE", invoiceNumber: "INV260088", amount: 12_000 },
  ],
};

/** One read of the Invoice list, which is the read that can fail for the whole page. */
function invoiceRead(guestOwes = true) {
  return lateRead<InvoicePage>({
    items: guestOwes
      ? [
          {
            id: "inv-guest",
            customer_id: GUEST,
            lease_id: null,
            status: "UNPAID",
            outstanding_balance: { currency: "USD", minor_units: 12_000 },
          } as InvoiceResource,
        ]
      : [],
    next_cursor: null,
    capabilities: [],
  });
}
type InvoiceRead = ReturnType<typeof invoiceRead>;

/**
 * Receive payment inside its real page, which owns the read after a save. The Invoice list is read
 * with `reads`, in this order. `again`: the first read answered on the Payments list, and Receive
 * payment is opened later with that data, while the second read runs.
 */
async function openPage(
  reads: InvoiceRead[],
  overrides: Partial<PaymentsApi> = {},
  again = false,
) {
  cleanup();
  const payments = api({
    payable: vi.fn((_property: string, customer: string) =>
      Promise.resolve(customer === GUEST ? GUEST_ITEMS : ITEMS),
    ),
    ...overrides,
  });
  const list = vi.fn<InvoiceApi["list"]>(() =>
    Promise.reject(new Error("a read that the test does not expect")),
  );
  for (const { read } of reads) list.mockImplementationOnce(read);
  const invoiceApi = { list };
  const leaseApi = {
    list: () =>
      Promise.resolve({
        items: [
          {
            lease_id: "lease-lim",
            unit_number: "U204",
            primary_tenant_id: LIM,
            primary_tenant_name: "Test Tenant",
            status: "SIGNED",
            start_date: "2026-03-01",
          } as LeaseResource,
        ],
        next_cursor: null,
        can_create: false,
      }),
  };
  const customerApi = {
    list: () =>
      Promise.resolve({
        items: [
          [LIM, "Test Tenant"] as const,
          [GUEST, "Test Guest"] as const,
        ].map(([customer_id, legal_name]) => ({
          customer_id,
          legal_name,
          active: true,
          relationship_indicators: [],
        })),
        next_cursor: null,
        can_manage: false,
      }),
  };
  const page = (active: boolean) => (
    <PaymentsPage
      active={active}
      capabilities={null}
      customerApi={customerApi}
      invoiceApi={invoiceApi}
      language="en"
      leaseApi={leaseApi}
      paymentsApi={payments}
      propertyId="property-1"
    />
  );
  window.history.replaceState(
    null,
    "",
    again ? "#/payments" : "#/payments/receive",
  );
  const view = render(page(true));
  await settle();
  if (again) {
    await reads[0]?.answer();
    await settle();
    act(() => {
      openPageInAddress("units", true);
    });
    view.rerender(page(false));
    act(() => {
      openPageInAddress("payments", true, "receive");
    });
    view.rerender(page(true));
    await settle();
  }
  return { payments, list };
}

function formShown(): boolean {
  return document.getElementById("rp-amt") !== null;
}

/** What the page shows: the saved result, the form, or else its words. */
function shownWords(): string {
  if (screen.queryByText(pyt("en", "done_pay_t")) !== null)
    return `"Payment recorded" with ${/RCP\d+/.exec(document.body.textContent)?.[0] ?? "no receipt number"}`;
  if (formShown()) return "the form";
  return `"${[...document.querySelectorAll("p, button")]
    .map((element) => element.textContent.trim())
    .join(" ")}"`;
}

/** The notice that the list of Customers may be old, and if it has Retry. */
function noticeWords(): string {
  const notice = [...document.querySelectorAll(".ui-notice")].find((element) =>
    element.textContent.includes(CUSTOMERS_OLD),
  );
  if (notice === undefined) return "no notice of an old list";
  const retry = [...notice.querySelectorAll("button")].some(
    (button) => button.textContent.trim() === pyt("en", "retry"),
  );
  return `the notice "${notice.querySelector("p")?.textContent.trim() ?? ""}" ${retry ? "with" : "without"} Retry`;
}

function expectPage(where: string, shows: string, notice: string | null) {
  const wanted = `${shows} and ${notice === null ? "no notice of an old list" : `the notice "${notice}" with Retry`}`;
  const found = `${shownWords()} and ${noticeWords()}`;
  expect
    .soft(
      found,
      `Receive payment, ${where}: expected ${wanted}; found ${found}`,
    )
    .toBe(wanted);
}

/** What the form holds: the Customer as the list shows it, the amount and the reference. */
function expectTyped(
  where: string,
  customer: string,
  amount: string,
  reference: string,
) {
  const value = (id: string) =>
    (document.getElementById(id) as HTMLInputElement | null)?.value ??
    "not there";
  const chosen =
    (document.getElementById("rp-cust") as HTMLSelectElement | null)
      ?.selectedOptions[0]?.textContent ?? "not there";
  const words = (who: string, money: string, text: string) =>
    `Customer "${who}", amount "${money}", reference "${text}"`;
  const wanted = words(customer, amount, reference);
  const found = words(chosen, value("rp-amt"), value("rp-ref"));
  expect
    .soft(
      found,
      `Receive payment, ${where}: expected ${wanted}; found ${found}`,
    )
    .toBe(wanted);
}

/** The payment was sent `times` times, each time with the same key and the same values. */
function expectSent(
  where: string,
  payments: ReturnType<typeof api>,
  times: number,
) {
  const calls = vi.mocked(payments.receive).mock.calls as unknown as (readonly [
    string,
    ReceiveInput,
    string,
  ])[];
  const words = (sent: number, keys: number, values: number) =>
    `sent ${String(sent)} time(s) with ${String(keys)} key(s) and ${String(values)} set(s) of values`;
  const wanted = words(times, 1, 1);
  const found = words(
    calls.length,
    new Set(calls.map(([, , key]) => key)).size,
    new Set(calls.map(([, body]) => JSON.stringify(body))).size,
  );
  expect
    .soft(
      found,
      `Receive payment, ${where}: expected the payment ${wanted}; found it ${found}`,
    )
    .toBe(wanted);
}

function expectSavedFrom(where: string, words: string) {
  const found =
    document.querySelector(".ui-notice.ok")?.textContent.trim() ??
    "no saved message";
  expect
    .soft(
      found.startsWith(words),
      `Receive payment, ${where}: expected the saved message to start with "${words}"; found "${found}"`,
    )
    .toBe(true);
}

/** Presses the first Retry of the page, when there is one. */
async function pressRetry() {
  const retry = [...document.querySelectorAll("button")].find(
    (button) => button.textContent.trim() === pyt("en", "retry"),
  );
  if (retry !== undefined) fireEvent.click(retry);
  await settle();
}

/** Presses a button of the confirm step, when that step is open. */
async function pressInConfirm(name: string) {
  const dialog = screen.queryByRole("dialog");
  const button =
    dialog === null
      ? undefined
      : within(dialog).queryAllByRole("button", { name })[0];
  if (button !== undefined) fireEvent.click(button);
  await settle();
}

/** Types a payment in the open form. */
async function typePayment(customer = LIM, amount = "400.00") {
  type("rp-cust", customer);
  await settle();
  type("rp-amt", amount);
  type("rp-ref", "100245789");
}

/** Presses Receive payment in the form and in the confirm step. No form: the checks say so. */
async function sendPayment() {
  if (!formShown()) return;
  await pressOnce();
  await pressInConfirm(pyt("en", "rp_submit"));
}

function expectReads(
  where: string,
  list: { mock: { calls: unknown[] } },
  count: number,
) {
  const found = list.mock.calls.length;
  expect
    .soft(
      found,
      `Receive payment, ${where}: expected ${String(count)} read(s) of the list; found ${String(found)}`,
    )
    .toBe(count);
}

describe("UX-45 Receive payment: a failed read never takes a saved payment or the open form away", () => {
  it("TEST-FE-2925 (UX-45) Payment recorded with its receipt number stays when the read after the save fails, with a notice and Retry, the open form keeps what was typed and the key of its payment, and the name of the Customer stays when the new list no longer has that Customer", async () => {
    const noAnswer = () =>
      vi
        .fn<PaymentsApi["receive"]>()
        .mockRejectedValueOnce(new InvoiceClientError(null, "NETWORK", true));

    // 1. The first read fails: there is no data, so only the failed notice with Retry shows.
    let first = invoiceRead();
    let second = invoiceRead();
    let third = invoiceRead();
    let fourth = invoiceRead();
    const fifth = invoiceRead();
    let { payments, list } = await openPage([
      first,
      second,
      third,
      fourth,
      fifth,
    ]);
    expectPage("the first read runs", `"${pyt("en", "loading")}"`, null);
    await first.fail();
    await settle();
    expectPage("the first read fails", FIRST_READ_FAILED, null);
    await pressRetry();
    await second.answer();
    await settle();
    expectPage("Retry of the first read answers", "the form", null);

    // 2. The read after the save fails: the result stays, and says that the payment is saved.
    await typePayment();
    await sendPayment();
    expectPage("the read after the save runs", RECORDED, null);
    await third.fail();
    await settle();
    let where = "the read after the save fails";
    expectPage(where, RECORDED, SAVED_CUSTOMERS_OLD);
    expectSavedFrom(where, "$400.00 from Test Tenant. Receipt RCP260045");
    expectSent(where, payments, 1);

    // 3. Retry on the result reads only: it runs, fails again, runs and answers.
    await pressRetry();
    expectPage("Retry on the result runs", RECORDED, null);
    await fourth.fail();
    await settle();
    expectPage("Retry on the result fails", RECORDED, SAVED_CUSTOMERS_OLD);
    await pressRetry();
    await fifth.answer();
    await settle();
    where = "Retry on the result answers";
    expectPage(where, RECORDED, null);
    expectReads(where, list, 5);
    expectSent(where, payments, 1);

    // 4. Receive another payment after the failed read: an empty form, with the list from before.
    first = invoiceRead();
    second = invoiceRead();
    third = invoiceRead();
    ({ payments, list } = await openPage([first, second, third]));
    await first.answer();
    await settle();
    await typePayment();
    await sendPayment();
    await second.fail();
    await settle();
    const another = screen.queryByRole("button", {
      name: pyt("en", "done_again"),
    });
    if (another !== null) fireEvent.click(another);
    await settle();
    where = "Receive another payment after the read failed";
    expectPage(where, "the form", CUSTOMERS_OLD);
    expectTyped(where, pyt("en", "f_choose"), "", "");
    await pressRetry();
    await third.answer();
    await settle();
    where = "Receive another payment, then Retry answers";
    expectPage(where, "the form", null);
    expectReads(where, list, 3);
    expectSent(where, payments, 1);

    // 5. Opened again with the data from before, and the new read fails while the person types.
    first = invoiceRead();
    second = invoiceRead();
    third = invoiceRead();
    ({ payments, list } = await openPage([first, second, third], {}, true));
    expectPage("opened again, the new read runs", "the form", null);
    await typePayment();
    await second.fail();
    await settle();
    where = "opened again, the new read fails while typing";
    expectPage(where, "the form", CUSTOMERS_OLD);
    expectTyped(where, "Test Tenant · U204", "400.00", "100245789");
    await pressRetry();
    await third.answer();
    await settle();
    where = "opened again, Retry answers while typing";
    expectPage(where, "the form", null);
    expectTyped(where, "Test Tenant · U204", "400.00", "100245789");
    expectReads(where, list, 3);

    // 6. The same while the payment is being sent: its answer still shows.
    first = invoiceRead();
    second = invoiceRead();
    third = invoiceRead();
    const answer = lateRead(RESULT);
    ({ payments, list } = await openPage(
      [first, second, third],
      { receive: vi.fn(answer.read) },
      true,
    ));
    await typePayment();
    await sendPayment();
    await second.fail();
    await settle();
    expectPage(
      "the read fails while the payment is sent",
      "the form",
      CUSTOMERS_OLD,
    );
    await answer.answer();
    await settle();
    where = "the payment is saved after the read failed";
    expectPage(where, RECORDED, null);
    await third.answer();
    await settle();
    expectPage(`${where}, the next read answers`, RECORDED, null);
    expectSent(where, payments, 1);

    // 7. No clear answer, then the read fails: the same press sends the same payment again.
    first = invoiceRead();
    second = invoiceRead();
    third = invoiceRead();
    ({ payments, list } = await openPage(
      [first, second, third],
      { receive: noAnswer().mockResolvedValue(RESULT) },
      true,
    ));
    await typePayment();
    await sendPayment();
    await second.fail();
    await settle();
    where = "no clear answer, then the read fails";
    expectPage(where, "the form", CUSTOMERS_OLD);
    await pressInConfirm(pyt("en", "rp_submit"));
    await third.answer();
    await settle();
    where = `${where}, the same press again`;
    expectPage(where, RECORDED, null);
    expectSent(where, payments, 2);

    // 8. The guest paid everything, so the read after the save no longer lists the guest.
    first = invoiceRead();
    second = invoiceRead(false);
    ({ payments, list } = await openPage([first, second], {
      receive: vi.fn(() => Promise.resolve(GUEST_RESULT)),
    }));
    await first.answer();
    await settle();
    await typePayment(GUEST, "120.00");
    await sendPayment();
    await second.answer();
    await settle();
    where = "the read after the save no longer lists the Customer";
    expectPage(where, RECORDED, null);
    expectSavedFrom(where, "$120.00 from Test Guest. Receipt RCP260045");
    expectSent(where, payments, 1);

    // 9. No clear answer and Cancel, but the payment was saved: the new list no longer has the
    // guest. The form keeps the guest, so the same press sends the same payment again.
    for (const way of ["the running read answers", "Retry answers"] as const) {
      first = invoiceRead();
      second = invoiceRead(false);
      third = invoiceRead(false);
      // The read after the save: it still runs at the last checks.
      fourth = invoiceRead(false);
      ({ payments, list } = await openPage(
        [first, second, third, fourth],
        { receive: noAnswer().mockResolvedValue(GUEST_RESULT) },
        true,
      ));
      await typePayment(GUEST, "120.00");
      await sendPayment();
      await pressInConfirm(pyt("en", "cancel"));
      if (way === "Retry answers") {
        await second.fail();
        await settle();
        await pressRetry();
        await third.answer();
      } else await second.answer();
      await settle();
      where = `no clear answer, Cancel, then ${way} without the Customer`;
      expectPage(where, "the form", null);
      expectTyped(where, "Test Guest", "120.00", "100245789");
      await sendPayment();
      where = `${where}, the same press again`;
      expectPage(where, RECORDED, null);
      expectSavedFrom(where, "$120.00 from Test Guest. Receipt RCP260045");
      expectSent(where, payments, 2);
    }
  });
});

const TENANT = LIM;
const SECOND = "customer-second";
const PAYERS = new Map([
  [TENANT, "Test Tenant"],
  [SECOND, "Second Tenant"],
  [GUEST, "Test Guest"],
]);
const TENANTS: InvoicesData = {
  ...DATA,
  names: new Map([
    [TENANT, "Test Tenant"],
    [SECOND, "Second Tenant"],
  ]),
  customerUnits: new Map([
    [TENANT, "U204"],
    [SECOND, "U101"],
  ]),
  customerLeases: new Map([
    [TENANT, "lease-one"],
    [SECOND, "lease-two"],
  ]),
};

/** The ways in which no clear answer comes back. */
const NO_NETWORK = new InvoiceClientError(null, "NETWORK", true);
const SERVER_DOWN = new InvoiceClientError(503, "SERVICE_UNAVAILABLE", true);
const NOT_READABLE = new InvoiceClientError(201, "INVALID_RESPONSE", true);

/**
 * What happens to one send. "not arrived": it never reaches the server. "answer lost": the server
 * handles it, and its answer does not come back. "late": the same as "not arrived" for the person,
 * but it reaches the server when the test calls `arrive`. An error: the server refuses it.
 */
type Send =
  | "answer"
  | "not arrived"
  | "answer lost"
  | "late"
  | InvoiceClientError;

/**
 * A small server that saves as the real one does (`app.receive_payment`, migration 20270311_230):
 * it looks for the key first. A stored key with the same values gives the first answer again, and
 * with other values it is refused; neither saves. A key that is not stored is a normal payment,
 * and a refused payment keeps no key. A new key is a new payment.
 */
function paymentServer(sends: Send[], unclear = NO_NETWORK) {
  const owed = new Map<string, PayableItem[]>([
    [TENANT, ITEMS],
    [GUEST, GUEST_ITEMS],
  ]);
  const stored = new Map<string, { values: string; result: ReceiveResult }>();
  const keys = new Set<string>();
  const saved: string[] = [];
  const late: (() => void)[] = [];

  const save = (
    input: ReceiveInput,
    key: string,
    refusal?: InvoiceClientError,
  ): ReceiveResult => {
    const values = JSON.stringify(input);
    const first = stored.get(key);
    if (first !== undefined) {
      if (first.values !== values)
        throw new InvoiceClientError(409, "IDEMPOTENCY_KEY_REUSED", false);
      return first.result;
    }
    if (refusal !== undefined) throw refusal;

    const payer = input.payer_customer_id;
    const items = owed.get(payer) ?? [];
    const cents =
      input.usd_accounting_amount?.minor_units ?? input.amount.minor_units;
    const pays = new Map(
      input.pays.targets.map((target) => [
        target.invoice_id ?? target.late_payment_charge_id ?? "",
        target.amount_usd_cents,
      ]),
    );
    const named = input.pays.mode === "NAMED";
    // Oldest first: the ticks must be what the server itself would pay now.
    let rest = cents;
    const oldest = items.flatMap((item) => {
      const amount = Math.min(rest, item.owed);
      rest -= amount;
      return amount > 0 ? [[item.id, amount]] : [];
    });
    const changed = named
      ? [...pays].some(
          ([id, amount]) =>
            amount > (items.find((item) => item.id === id)?.owed ?? 0),
        )
      : JSON.stringify([...pays]) !== JSON.stringify(oldest);
    if (changed)
      throw new InvoiceClientError(409, "RECEIVE_PAYMENT_CHANGED", false);
    const credit =
      cents - [...pays.values()].reduce((total, amount) => total + amount, 0);
    const still = items
      .map((item) => ({ ...item, owed: item.owed - (pays.get(item.id) ?? 0) }))
      .filter((item) => item.owed > 0);
    if (named && credit > 0 && still.length > 0)
      throw new InvoiceClientError(
        409,
        "RECEIVE_PAYMENT_LEFT_WHILE_OWING",
        false,
      );

    const result: ReceiveResult = {
      paymentId: `payment-${String(stored.size + 1)}`,
      receiptNumber: `RCP${String(260_101 + stored.size)}`,
      currency: input.amount.currency,
      receivedMinor: input.amount.minor_units,
      usdCents: cents,
      allocations: items
        .filter((item) => pays.has(item.id))
        .map((item) => ({
          kind: item.kind,
          invoiceNumber: item.invoiceNumber,
          amount: pays.get(item.id) ?? 0,
        })),
      left: 0,
      credit,
    };
    stored.set(key, { values, result });
    owed.set(payer, still);
    saved.push(
      `$${(cents / 100).toFixed(2)} from ${PAYERS.get(payer) ?? payer}, $${(credit / 100).toFixed(2)} of it as Credit`,
    );
    return result;
  };

  return {
    saved,
    keys,
    payable: vi.fn<PaymentsApi["payable"]>((_property, customer) =>
      Promise.resolve(owed.get(customer) ?? []),
    ),
    receive: vi.fn<PaymentsApi["receive"]>(
      (_property, input, key) =>
        new Promise((resolve) => {
          keys.add(key);
          const send = sends.shift() ?? "answer";
          if (send === "not arrived") throw unclear;
          if (send === "late" || send === "answer lost") {
            const handle = () => {
              try {
                save(input, key);
              } catch {
                // Refused: nothing is saved, and nobody hears of it.
              }
            };
            if (send === "late") late.push(handle);
            else handle();
            throw unclear;
          }
          if (send === "answer") {
            resolve(save(input, key));
            return;
          }
          // Only a 409 comes from the place that looks for the key; the others come before it.
          if (send.status !== 409) throw send;
          resolve(save(input, key, send));
        }),
    ),
    /** The late sends reach the server now. */
    arrive: () => {
      for (const handle of late.splice(0)) handle();
    },
  };
}
type PaymentServer = ReturnType<typeof paymentServer>;

const NO_ANSWER =
  "No answer came back, so it is not known whether the payment was saved. Press Receive payment again: the same payment is saved only once.";
const STILL_CHANGED =
  "This Customer's Invoices changed meanwhile, so this press did not go through. Check the ticks, then press Receive payment again.";
const STILL_REFUSED =
  "This press did not go through. Check the values, then press Receive payment again.";
const ANSWER_NOT_FETCHED =
  "An earlier press was saved. What you entered after it was not. Press Receive payment again to see the saved payment, or look in Payments. Do not record it again.";

/**
 * A text that names payments between two fixed parts, such as "$400.00 from Test Tenant" or
 * "1,633,200 ៛ from Test Tenant".
 */
interface NamingText {
  start: string;
  end: string;
}
const NOT_KNOWN: NamingText = {
  start: "It is not known if a payment was saved: ",
  end: ". Press Receive payment again to find out. Only one payment is saved, also if you change something first. Or look in Payments before you record it again.",
};
const SAVED_EARLIER: NamingText = {
  start: "This payment was saved by an earlier press. Not saved: ",
  end: ". If that is another payment, press Receive another payment and enter it. If the saved payment is wrong, a Manager reverses it on its Receipt.",
};
const EARLIER_NOT_SAVED: NamingText = {
  start: "An earlier press was not saved: ",
  end: ". Only this payment is saved.",
};
/** In place of SAVED_EARLIER when no press with another amount or Customer was left unsaved. */
const SAVED_SAME_MONEY =
  "This payment was saved by an earlier press. What you changed after that press was not saved, for example the ticks, the note, the reference or the time. Do not record the same money again. If the saved payment is wrong, a Manager reverses it on its Receipt.";
/** Both texts about an earlier press that was saved start with this. */
const BY_EARLIER_PRESS = "This payment was saved by an earlier press.";
const PAYMENT_NAME =
  /(?:\$\d+\.\d\d|\d{1,3}(?:,\d{3})* ៛) from (?:Test Tenant|Second Tenant|Test Guest)/g;

function naming({ start, end }: NamingText, ...payments: string[]): string {
  return `${start}${[...payments].sort().join(", ")}${end}`;
}

/** The payments that a text names, in one fixed order: the order on the screen is not checked. */
function inOrder(text: string): string {
  return [NOT_KNOWN, SAVED_EARLIER, EARLIER_NOT_SAVED].reduce((found, part) => {
    const from = found.indexOf(part.start);
    const to = found.indexOf(part.end, from + part.start.length);
    if (from < 0 || to < 0) return found;
    const list = found.slice(from + part.start.length, to);
    // Anything but names and what stands between them is left as it is, so the check shows it.
    if (!/^(?:, and |, |; | and )*$/.test(list.replace(PAYMENT_NAME, "")))
      return found;
    return `${found.slice(0, from)}${naming(part, ...(list.match(PAYMENT_NAME) ?? []))}${found.slice(to + part.end.length)}`;
  }, text);
}

function paragraphs(part: ParentNode, selector: string): string {
  return inOrder(
    [...part.querySelectorAll(selector)]
      .map((element) => element.textContent.trim())
      .join(" "),
  );
}

/** The words of the notices in the confirm step when it is open, else on the page. */
function noticesShown(): string {
  const words = paragraphs(
    screen.queryByRole("dialog") ?? document,
    ".ui-notice p",
  );
  return words === "" ? "no notice" : words;
}

/** `more`: words that only the failure message shows. */
function expectWords(where: string, wanted: string, found: string, more = "") {
  expect
    .soft(
      found,
      `Receive payment, ${where}: expected ${wanted}; found ${found}${more}`,
    )
    .toBe(wanted);
}

function expectNotices(where: string, wanted: string, inConfirm: boolean) {
  const words = (open: boolean, notices: string) =>
    `${open ? "in the confirm step" : "on the form"}: ${notices}`;
  expectWords(
    where,
    words(inConfirm, wanted),
    words(screen.queryByRole("dialog") !== null, noticesShown()),
  );
}

/** While it is not known if a payment was saved, no word says that it was not. */
function expectNeverNotSaved(where: string) {
  const notices = noticesShown();
  const wanted = "no words that the payment was not saved";
  expectWords(
    where,
    wanted,
    /not saved|nothing was saved/i.test(notices) ? notices : wanted,
  );
}

/** Reload and closing the tab ask first, or not. */
function expectReloadAsks(where: string, wanted: boolean) {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  const words = (asks: boolean) =>
    asks ? "that reload asks first" : "that reload does not ask";
  expectWords(where, words(wanted), words(event.defaultPrevented));
}

function expectPayments(
  where: string,
  server: PaymentServer,
  payments: number,
  keys: number,
) {
  const count = (many: number, word: string) =>
    `${String(many)} ${word}${many === 1 ? "" : "s"}`;
  const words = (saved: number, sent: number) =>
    `${count(saved, "payment")} saved with ${count(sent, "key")}`;
  expectWords(
    where,
    words(payments, keys),
    words(server.saved.length, server.keys.size),
    ` (${server.saved.join("; ")})`,
  );
}

/** The saved payment that the page shows, and what it says about another press. */
function resultShown(presses: number): string {
  const after = `after ${String(presses)} press(es)`;
  if (screen.queryByText(pyt("en", "done_pay_t")) === null)
    return `${after} no result, but ${noticesShown()}`;
  const notices = [...document.querySelectorAll(".ui-notice")].map((notice) =>
    paragraphs(notice, "p"),
  );
  const at = notices.findIndex((words) => words.includes("Receipt RCP"));
  const saved =
    /^.*?Receipt RCP\d+/.exec(notices[at] ?? "")?.[0] ?? "no saved message";
  const others = notices.flatMap((words, index) =>
    /earlier press/i.test(words)
      ? [
          `${words.startsWith(BY_EARLIER_PRESS) ? (index < at ? "above it " : "below it ") : ""}"${words}"`,
        ]
      : [],
  );
  return `${after} "${saved}" and ${others.join(" and ") || "no words about another press"}`;
}

/** `other`: the words about another press; when an earlier press was saved, they stand above. */
function expectResult(
  where: string,
  presses: number,
  saved: string,
  other: string | null,
) {
  const words =
    other === null
      ? "no words about another press"
      : `${other.startsWith(BY_EARLIER_PRESS) ? "above it " : ""}"${other}"`;
  expectWords(
    where,
    `after 1 press(es) "${saved}" and ${words}`,
    resultShown(presses),
  );
}

describe("UX-45 Receive payment: after no clear answer, one payment is saved only once", () => {
  it("TEST-FE-2927 (UX-45, DL-413) after no clear answer every later press keeps the key, so a changed value, Cancel, Clear, another Customer or a new list without the guest never saves the payment a second time, the warning stays until the answer is known, nothing says before that that it was not saved, and the result names what was not saved", async () => {
    const WHEN = nowText(new Date(Date.now() - 3_600_000));
    const cancel = () => pressInConfirm(pyt("en", "cancel"));

    const open = async (server: PaymentServer) => {
      cleanup();
      render(
        <ReceivePayment
          api={api({ payable: server.payable, receive: server.receive })}
          data={TENANTS}
          language="en"
          onSaved={vi.fn()}
          propertyId="property-1"
        />,
      );
      await settle();
    };
    /** The time is typed too, so that the same payment has the same values a minute later. */
    const fill = async (customer: string, amount: string) => {
      await typePayment(customer, amount);
      type("rp-when", WHEN);
    };
    /** One press on Receive payment, through the confirm step when it is not open yet. */
    const press = async () => {
      if (screen.queryByRole("dialog") === null) await pressOnce();
      await pressInConfirm(pyt("en", "rp_submit"));
      await settle();
    };
    /** Presses until a payment shows as recorded, as the messages ask. Gives the presses. */
    const pressOn = async () => {
      let presses = 0;
      while (formShown() && presses < 5) {
        await press();
        presses += 1;
      }
      return presses;
    };
    const clickButton = async (name: string) => {
      const button = screen.queryByRole("button", { name });
      if (button !== null) fireEvent.click(button);
      await settle();
    };
    const clearForm = () => clickButton(pyt("en", "clear"));
    const anotherPayment = () => clickButton(pyt("en", "done_again"));

    // 1. The first payment is saved and its answer is lost. Whatever changes, it stays the one
    // payment, and the result shows it. It names what was not saved, but never the same money:
    // the same amount from the same Customer is in the app already.
    const FIRST_SAVED = "$400.00 from Test Tenant. Receipt RCP260101";
    const NOTE = "For the oldest Invoice";
    const changeNote = () => {
      type("rp-note", NOTE);
      return settle();
    };
    const ways: readonly {
      way: string;
      unclear: InvoiceClientError;
      /** $400.00 from Test Tenant when left out. */
      first?: { enter: () => Promise<void>; saved: string };
      other: string;
      change: () => Promise<void>;
    }[] = [
      {
        way: "a changed amount",
        unclear: NO_NETWORK,
        other: naming(SAVED_EARLIER, "$450.00 from Test Tenant"),
        change: () => {
          type("rp-amt", "450.00");
          return settle();
        },
      },
      {
        way: "a changed note",
        unclear: SERVER_DOWN,
        other: SAVED_SAME_MONEY,
        change: changeNote,
      },
      {
        way: "changed ticks",
        unclear: NO_NETWORK,
        other: SAVED_SAME_MONEY,
        change: () => {
          // Without the late-payment charge the ticks are $353.00 and $47.00, so the amount that
          // a tick by hand fills in is $400.00 again.
          fireEvent.click(tickBox(1));
          return settle();
        },
      },
      {
        way: "a changed note of a payment in riel",
        unclear: NO_NETWORK,
        first: {
          enter: async () => {
            chooseRiel();
            await fill(TENANT, "1633200");
          },
          saved: "1,633,200 ៛ from Test Tenant. Receipt RCP260101",
        },
        other: SAVED_SAME_MONEY,
        change: changeNote,
      },
      {
        way: "another Customer and back with another amount",
        unclear: NOT_READABLE,
        other: naming(SAVED_EARLIER, "$390.00 from Test Tenant"),
        change: async () => {
          await fill(SECOND, "250.00");
          await fill(TENANT, "390.00");
        },
      },
      {
        way: "Clear and the payment of the next Customer",
        unclear: NO_NETWORK,
        other: naming(SAVED_EARLIER, "$250.00 from Second Tenant"),
        change: async () => {
          await clearForm();
          await fill(SECOND, "250.00");
        },
      },
    ];
    let server = paymentServer([]);
    let where = "";
    let presses = 0;
    for (const { way, unclear, first, other, change } of ways) {
      server = paymentServer(["answer lost"], unclear);
      await open(server);
      if (first === undefined) await fill(TENANT, "400.00");
      else await first.enter();
      await press();
      await cancel();
      await change();
      presses = await pressOn();
      where = `no clear answer then ${way}`;
      expectPayments(where, server, 1, 1);
      expectResult(where, presses, first?.saved ?? FIRST_SAVED, other);
    }
    // The money of the next Customer is entered again, as the result says: a payment of its own.
    await anotherPayment();
    expectNotices(`${where}, Receive another payment`, "no notice", false);
    await fill(SECOND, "250.00");
    presses = await pressOn();
    where = `${where}, entered again after the result`;
    expectPayments(where, server, 2, 2);
    expectResult(
      where,
      presses,
      "$250.00 from Second Tenant. Receipt RCP260102",
      null,
    );

    // 2 and 7. A press that is refused, or never sent. After no clear answer it never says that
    // the payment was not saved. With only clear answers it says and sends what it did before.
    const REFUSED =
      "The payment was not saved. Check the values and try again.";
    const left = (rest: string) =>
      `${rest} is left and other Invoices are still unpaid. Tick another Invoice.`;
    const tooMany =
      "This Customer owes more than 100 items. Tick only what the Customer names.";
    const refusals: readonly {
      what: string;
      error: InvoiceClientError;
      /** After no clear answer, under the words that it is not known. */
      later: (rest: string) => string;
      /** With only clear answers. */
      alone: (rest: string) => string;
      closes?: boolean;
      byHand?: boolean;
    }[] = [
      {
        what: "a refusal: the Invoices changed",
        error: new InvoiceClientError(409, "RECEIVE_PAYMENT_CHANGED", false),
        later: () => STILL_CHANGED,
        alone: () =>
          "This Customer's Invoices changed meanwhile, so nothing was saved. The list now shows what is owed; check the ticks and press Receive payment again.",
        closes: true,
      },
      {
        what: "a refusal: money is left",
        error: new InvoiceClientError(
          409,
          "RECEIVE_PAYMENT_LEFT_WHILE_OWING",
          false,
        ),
        later: left,
        alone: left,
        // The server says this only for ticks set by hand.
        byHand: true,
      },
      {
        what: "a refusal: too many items",
        error: new InvoiceClientError(409, "RECEIVE_PAYMENT_TOO_MANY", false),
        later: () => tooMany,
        alone: () => tooMany,
      },
      {
        what: "a refusal: a conflict",
        error: new InvoiceClientError(409, "CONFLICT", false),
        later: () => STILL_REFUSED,
        alone: () => REFUSED,
      },
      {
        what: "a refusal: no right",
        error: new InvoiceClientError(403, "FORBIDDEN", false),
        later: () => STILL_REFUSED,
        alone: () => REFUSED,
      },
      {
        what: "a refusal: a wrong value",
        error: new InvoiceClientError(422, "VALIDATION_ERROR", false),
        later: () => STILL_REFUSED,
        alone: () => REFUSED,
      },
      {
        what: "a press that is never sent",
        error: new InvoiceClientError(null, "WORKSPACE_INVALIDATED", false),
        later: () => STILL_REFUSED,
        alone: () => REFUSED,
      },
    ];
    for (const { what, error, later, alone, closes, byHand } of refusals)
      for (const changed of [false, true])
        for (const unclearFirst of [true, false]) {
          server = paymentServer(
            unclearFirst ? ["not arrived", error] : [error],
          );
          await open(server);
          await fill(TENANT, "500.00");
          if (byHand === true) {
            // Everything stays ticked, now by hand; a tick fills the amount, so it is typed again.
            fireEvent.click(tickBox(2));
            fireEvent.click(tickBox(2));
            type("rp-amt", "500.00");
          }
          const change = async () => {
            if (!changed) return;
            await cancel();
            type("rp-amt", "510.00");
          };
          await press();
          if (unclearFirst) {
            await change();
            await press();
            // $435.30 is owed.
            const reason = later(changed ? "$74.70" : "$64.70");
            where = `no clear answer, then ${changed ? "a changed amount" : "the same values"} and ${what}`;
            expectNeverNotSaved(where);
            expectNotices(
              where,
              `${naming(NOT_KNOWN, "$500.00 from Test Tenant")} ${reason}`,
              closes !== true,
            );
          } else {
            where = `only clear answers, ${what}`;
            expectNotices(where, alone("$64.70"), closes !== true);
            await change();
          }
          presses = await pressOn();
          where = `${where}, then ${changed && !unclearFirst ? "a changed amount that is saved" : "a press that is saved"}`;
          expectPayments(where, server, 1, changed && !unclearFirst ? 2 : 1);
          expectResult(
            where,
            presses,
            `${changed ? "$510.00" : "$500.00"} from Test Tenant. Receipt RCP260101`,
            changed && unclearFirst
              ? naming(EARLIER_NOT_SAVED, "$500.00 from Test Tenant")
              : null,
          );
        }

    // 3. The warning stays until the answer is known, and reload asks until then.
    const warning = naming(NOT_KNOWN, "$400.00 from Test Tenant");
    server = paymentServer(["not arrived"]);
    await open(server);
    await fill(TENANT, "400.00");
    await press();
    expectNotices("no clear answer", NO_ANSWER, true);
    await cancel();
    expectNotices("no clear answer then Cancel", warning, false);
    expectReloadAsks("no clear answer then Cancel", true);
    await pressOnce();
    expectNotices("the confirm step opened again", warning, true);
    await cancel();
    type("rp-cust", SECOND);
    await settle();
    expectNotices("no clear answer then another Customer", warning, false);
    expectReloadAsks("no clear answer then another Customer", true);
    await clearForm();
    expectNotices("no clear answer then Clear", warning, false);
    expectReloadAsks("no clear answer then Clear", true);
    await pressOnce();
    expectNotices("a press on the empty form after Clear", warning, false);
    await fill(TENANT, "400.00");
    presses = await pressOn();
    where = "no clear answer, Clear, then the same payment entered again";
    expectPayments(where, server, 1, 1);
    expectResult(where, presses, FIRST_SAVED, null);
    expectReloadAsks(where, false);
    await anotherPayment();
    where = `${where}, then Receive another payment`;
    expectNotices(where, "no notice", false);
    expectReloadAsks(where, false);

    // 4. The guest's payment is saved and its answer is lost, so the new list no longer has the
    // guest. The money is not saved again as Credit, and the result still names the guest.
    for (const [way, notSaved, change] of [
      [
        "a changed amount",
        "$125.00 from Test Guest",
        () => {
          type("rp-amt", "125.00");
          return settle();
        },
      ],
      [
        "Clear and the payment of another Customer",
        "$400.00 from Test Tenant",
        async () => {
          await clearForm();
          await fill(TENANT, "400.00");
        },
      ],
    ] as const) {
      server = paymentServer(["answer lost"]);
      const first = invoiceRead();
      const second = invoiceRead(false);
      // The reads after a save: they still run at the last checks.
      await openPage(
        [first, second, invoiceRead(false), invoiceRead(false)],
        { payable: server.payable, receive: server.receive },
        true,
      );
      await fill(GUEST, "120.00");
      await press();
      await cancel();
      await second.answer();
      await settle();
      where =
        "the guest, no clear answer, Cancel, a new list without the guest";
      expectNotices(where, naming(NOT_KNOWN, "$120.00 from Test Guest"), false);
      await change();
      presses = await pressOn();
      where = `${where}, then ${way}`;
      expectPayments(where, server, 1, 1);
      expectResult(
        where,
        presses,
        "$120.00 from Test Guest. Receipt RCP260101",
        naming(SAVED_EARLIER, notSaved),
      );
    }

    // 5. The earlier presses were not saved: the changed payment is, once, and they are named.
    for (const amounts of [
      ["400.00", "450.00"],
      ["400.00", "450.00", "460.00"],
    ]) {
      const earlier = amounts.slice(0, -1);
      const last = amounts.at(-1) ?? "";
      server = paymentServer(earlier.map(() => "not arrived"));
      await open(server);
      await fill(TENANT, "");
      for (const amount of earlier) {
        type("rp-amt", amount);
        await press();
        await cancel();
      }
      type("rp-amt", last);
      presses = await pressOn();
      where = `${String(earlier.length)} press(es) not saved and with no clear answer, then a changed amount`;
      expectPayments(where, server, 1, 1);
      expectResult(
        where,
        presses,
        `$${last} from Test Tenant. Receipt RCP260101`,
        naming(
          EARLIER_NOT_SAVED,
          ...earlier.map((amount) => `$${amount} from Test Tenant`),
        ),
      );
    }
    // Only the note is changed: the saved payment is the same money, so no press is named.
    server = paymentServer(["not arrived"]);
    await open(server);
    await fill(TENANT, "400.00");
    await press();
    await cancel();
    await changeNote();
    presses = await pressOn();
    where =
      "1 press(es) not saved and with no clear answer, then a changed note";
    expectPayments(where, server, 1, 1);
    expectResult(where, presses, FIRST_SAVED, null);
    // The first press reaches the server only after the changed payment is saved.
    server = paymentServer(["late"]);
    await open(server);
    await fill(SECOND, "250.00");
    await press();
    await cancel();
    type("rp-amt", "260.00");
    await pressOn();
    server.arrive();
    expectPayments(
      "no clear answer, a changed amount is saved, then the first press arrives late",
      server,
      1,
      1,
    );

    // 6. The server says that an earlier press was saved, and the answer of that one is lost too.
    server = paymentServer(["answer lost", "answer", "answer lost"]);
    await open(server);
    await fill(TENANT, "400.00");
    await press();
    await cancel();
    type("rp-amt", "450.00");
    await press();
    where = "an earlier press was saved, and its answer cannot be fetched";
    expectNotices(where, ANSWER_NOT_FETCHED, true);
    presses = await pressOn();
    where = `${where}, the next press`;
    expectPayments(where, server, 1, 1);
    expectResult(
      where,
      presses,
      FIRST_SAVED,
      naming(SAVED_EARLIER, "$450.00 from Test Tenant"),
    );

    // 8. Two presses with no clear answer, and one of them was saved: a third press with other
    // values finds it, whichever it was, and the result names both of the others.
    for (const [which, sends, saved, notSaved] of [
      [
        "second",
        ["not arrived", "answer lost"],
        "$450.00",
        ["$400.00 from Test Tenant", "$460.00 from Test Tenant"],
      ],
      [
        "first",
        ["answer lost", "answer lost"],
        "$400.00",
        ["$450.00 from Test Tenant", "$460.00 from Test Tenant"],
      ],
    ] as const) {
      server = paymentServer([...sends]);
      await open(server);
      await fill(TENANT, "400.00");
      await press();
      await cancel();
      type("rp-amt", "450.00");
      await press();
      where = `two presses with no clear answer, the ${which} one saved`;
      expectNeverNotSaved(where);
      const both = naming(
        NOT_KNOWN,
        "$400.00 from Test Tenant",
        "$450.00 from Test Tenant",
      );
      expectNotices(where, both, true);
      await cancel();
      expectNotices(`${where}, then Cancel`, both, false);
      type("rp-amt", "460.00");
      presses = await pressOn();
      where = `${where}, then a third press with other values`;
      expectPayments(where, server, 1, 1);
      expectResult(
        where,
        presses,
        `${saved} from Test Tenant. Receipt RCP260101`,
        naming(SAVED_EARLIER, ...notSaved),
      );
    }

    // 9. One press that was not saved has the amount and the Customer of the saved payment, and
    // another one has another amount: only the other one is named.
    for (const { what, sends, entered, other } of [
      {
        what: "the first of three presses saved, then a changed note, then a changed amount",
        sends: ["answer lost", "answer lost"],
        entered: [
          ["400.00", ""],
          ["400.00", NOTE],
          ["460.00", NOTE],
        ],
        other: naming(SAVED_EARLIER, "$460.00 from Test Tenant"),
      },
      {
        what: "the last of three presses saved, after another note and another amount",
        sends: ["not arrived", "not arrived"],
        entered: [
          ["400.00", ""],
          ["450.00", ""],
          ["400.00", NOTE],
        ],
        other: naming(EARLIER_NOT_SAVED, "$450.00 from Test Tenant"),
      },
    ] as const) {
      server = paymentServer([...sends]);
      await open(server);
      await fill(TENANT, "");
      for (const [index, [amount, note]] of entered.entries()) {
        type("rp-amt", amount);
        type("rp-note", note);
        if (index === entered.length - 1) break;
        await press();
        await cancel();
      }
      presses = await pressOn();
      where = `no clear answer, ${what}`;
      expectPayments(where, server, 1, 1);
      expectResult(where, presses, FIRST_SAVED, other);
    }

    // 10. Two presses with other values and no clear answer: the confirm step names each payment
    // that may be saved, before Cancel too, and the same money once. Dollars and riel are two
    // amounts, also when the riel is worth the same dollars. Then the second press is sent again.
    const DOLLARS = "$400.00 from Test Tenant";
    const RIEL = "1,633,200 ៛ from Test Tenant";
    const inDollars = () => fill(TENANT, "400.00");
    const inRiel = async () => {
      chooseRiel();
      await fill(TENANT, "1633200");
    };
    for (const { what, enter, first, change, second } of [
      {
        what: "a changed note",
        enter: inDollars,
        first: DOLLARS,
        change: changeNote,
        second: DOLLARS,
      },
      {
        what: "the payment of another Customer",
        enter: inDollars,
        first: DOLLARS,
        change: () => fill(SECOND, "250.00"),
        second: "$250.00 from Second Tenant",
      },
      {
        what: "riel worth the same dollars",
        enter: inDollars,
        first: DOLLARS,
        change: async () => {
          chooseRiel();
          type("rp-amt", "1633200");
          await settle();
        },
        second: RIEL,
      },
      {
        what: "the dollars that the riel is worth",
        enter: inRiel,
        first: RIEL,
        change: async () => {
          fireEvent.click(screen.getByRole("button", { name: /US dollar/ }));
          type("rp-amt", "400.00");
          await settle();
        },
        second: DOLLARS,
      },
    ])
      for (const firstSaved of [false, true]) {
        const send = firstSaved ? "answer lost" : "not arrived";
        server = paymentServer([send, send]);
        await open(server);
        await enter();
        await press();
        const start = `${first}, ${firstSaved ? "saved" : "not saved"} and with no clear answer`;
        expectNotices(start, NO_ANSWER, true);
        await cancel();
        expectNotices(`${start}, then Cancel`, naming(NOT_KNOWN, first), false);
        await change();
        await press();
        where = `${start}, then ${what} with no clear answer`;
        const maybeSaved = naming(NOT_KNOWN, ...new Set([first, second]));
        expectNotices(where, maybeSaved, true);
        await cancel();
        expectNotices(`${where}, then Cancel`, maybeSaved, false);
        presses = await pressOn();
        where = `${where}, then the same press again`;
        expectPayments(where, server, 1, 1);
        const sameMoneyWords = firstSaved ? SAVED_SAME_MONEY : null;
        expectResult(
          where,
          presses,
          `${firstSaved ? first : second}. Receipt RCP260101`,
          first === second
            ? sameMoneyWords
            : naming(
                firstSaved ? SAVED_EARLIER : EARLIER_NOT_SAVED,
                firstSaved ? second : first,
              ),
        );
      }

    // 11. A second press with the same values, in the open confirm step or after Cancel: there is
    // only one payment, so the first words stay.
    for (const cancelled of [false, true]) {
      server = paymentServer(["not arrived", "not arrived"]);
      await open(server);
      await fill(TENANT, "400.00");
      await press();
      if (cancelled) await cancel();
      await press();
      where = `two presses with the same values and no clear answer${cancelled ? ", Cancel between them" : ""}`;
      expectNotices(where, NO_ANSWER, true);
      await cancel();
      expectNotices(`${where}, then Cancel`, warning, false);
      presses = await pressOn();
      where = `${where}, then the same press again`;
      expectPayments(where, server, 1, 1);
      expectResult(where, presses, FIRST_SAVED, null);
    }
  });
});

type ListName = "Lease" | "Customer";

/** A made-up Customer: a tenant has a signed Lease with a Unit, a guest has none. */
interface Person {
  id: string;
  name: string;
  unit?: string;
  owes: boolean;
}

/** What the person who is signed in may do, apart from the two lists. */
const RECEIVE_RIGHTS = [
  "payments.read",
  "payments.record",
  "payments.allocate",
  "receipts.read",
  "invoices.read",
];
const ALL_RIGHTS = [...RECEIVE_RIGHTS, "leases.read", "customers.read"];

/**
 * The server of the three lists. The Lease and the Customer list go through the real clients. As
 * in the real server, a person without `leases.read` gets 404 for the Lease list (lease_api.py),
 * and a person with neither `customers.read` nor `customers.manage` gets 403 for the Customer
 * list (customer_api.py). A list that is `down` answers 500.
 */
function listServer(rights: readonly string[] = ALL_RIGHTS) {
  const people: Person[] = [
    { id: TENANT, name: "Test Tenant", unit: "U204", owes: true },
    { id: SECOND, name: "Second Tenant", unit: "U101", owes: false },
    { id: GUEST, name: "Test Guest", owes: true },
  ];
  const down = new Set<ListName>();
  const asked: Record<ListName, number> = { Lease: 0, Customer: 0 };
  let gate: Promise<void> = Promise.resolve();
  let openGate: () => void = () => undefined;

  const leases = () =>
    people.flatMap(({ id, name, unit }) =>
      unit === undefined
        ? []
        : [
            {
              lease_id: `lease-${id}`,
              unit_id: `unit-${unit}`,
              unit_number: unit,
              primary_tenant_id: id,
              primary_tenant_name: name,
              status: "SIGNED",
              start_date: "2026-03-01",
            },
          ],
    );
  const customers = () =>
    people.map(({ id, name }) => ({
      customer_id: id,
      legal_name: name,
      phone_number: null,
      active: true,
      relationship_indicators: [],
    }));
  const statusOf = (name: ListName) => {
    if (name === "Lease" && !rights.includes("leases.read")) return 404;
    if (
      name === "Customer" &&
      !rights.includes("customers.read") &&
      !rights.includes("customers.manage")
    )
      return 403;
    return down.has(name) ? 500 : 200;
  };

  return {
    rights,
    people,
    down,
    asked,
    fetch: async (path: string) => {
      const name = /\/(leases|customers)$/.exec(path)?.[1];
      if (name === undefined) throw new Error(`no answer for ${path}`);
      const list = name === "leases" ? "Lease" : "Customer";
      asked[list] += 1;
      await gate;
      const status = statusOf(list);
      const body =
        status === 200
          ? {
              data: list === "Lease" ? leases() : customers(),
              page: { next_cursor: null, limit: 50 },
              meta: { can_create: false, can_manage: false },
            }
          : { error: { message: "refused" } };
      return {
        ok: status === 200,
        status,
        headers: new Headers(),
        json: () => Promise.resolve(body),
      };
    },
    invoiceApi: {
      list: () =>
        Promise.resolve<InvoicePage>({
          items: people
            .filter(({ owes }) => owes)
            .map(
              ({ id }) =>
                ({
                  id: `inv-${id}`,
                  customer_id: id,
                  lease_id: null,
                  status: "UNPAID",
                  outstanding_balance: { currency: "USD", minor_units: 12_000 },
                }) as InvoiceResource,
            ),
          next_cursor: null,
          capabilities: [],
        }),
    },
    /** The next reads of the Lease and the Customer list wait for `release`. */
    hold: () => {
      gate = new Promise((done) => {
        openGate = done;
      });
    },
    release: async () => {
      openGate();
      await settle();
    },
  };
}
type ListServer = ReturnType<typeof listServer>;

// One object each, as in the app: a new one would make the page read again.
const LEASE_LISTS = { list: leaseClient.list };
const CUSTOMER_LISTS = { list: customerClient.list };

/**
 * The real page with these lists. `opened`: the address it opens with. `known`: the app has read
 * the rights of the person already; else they are null until `rightsArrive`, as in App.tsx.
 */
async function openWithLists(
  lists: ListServer,
  opened: string,
  {
    known = false,
    payments = api(),
  }: { known?: boolean; payments?: ReturnType<typeof api> } = {},
) {
  cleanup();
  vi.stubGlobal("fetch", lists.fetch);
  const rights = new Set(lists.rights);
  let capabilities = known ? rights : null;
  const page = (active: boolean) => (
    <PaymentsPage
      active={active}
      capabilities={capabilities}
      customerApi={CUSTOMER_LISTS}
      invoiceApi={lists.invoiceApi}
      language="en"
      leaseApi={LEASE_LISTS}
      paymentsApi={payments}
      propertyId="property-1"
    />
  );
  window.history.replaceState(null, "", opened);
  const view = render(page(true));
  await settle();
  return {
    rightsArrive: async () => {
      capabilities = rights;
      view.rerender(page(true));
      await settle();
    },
    /** Another page, then Receive payment: it opens with the data from before and reads again. */
    openAgain: async () => {
      act(() => {
        openPageInAddress("units", true);
      });
      view.rerender(page(false));
      act(() => {
        openPageInAddress("payments", true, "receive");
      });
      view.rerender(page(true));
      await settle();
    },
  };
}

const PAYMENTS_LIST = hashForPage("payments");
const RECEIVE = hashForPage("payments", "receive");
const EVERYBODY = ["Test Guest", "Second Tenant · U101", "Test Tenant · U204"];
const FAILED_NOTICE = "the failed notice with Retry";
const NO_NOTICE = "no notice";

function noticeOf(text: string, retry: boolean): string {
  return `the notice "${text}" ${retry ? "with" : "without"} Retry`;
}
const FORM_OLD = noticeOf(CUSTOMERS_OLD, true);
const SAVED_OLD = noticeOf(SAVED_CUSTOMERS_OLD, true);

/** Every notice of the page in its order, but not the green ones. */
function noticesOnPage(): string {
  const found = [...document.querySelectorAll(".ui-notice:not(.ok)")].map(
    (notice) =>
      noticeOf(
        paragraphs(notice, "p"),
        [...notice.querySelectorAll("button")].some(
          (button) => button.textContent.trim() === pyt("en", "retry"),
        ),
      ),
  );
  return found.length === 0 ? NO_NOTICE : found.join(", then ");
}

function formWith(listed: readonly string[], notices: string): string {
  return `the form with ${String(listed.length)} Customer(s) (${listed.join(", ")}) and ${notices}`;
}

/** The failed notice, or the form with who can be chosen, or the result, with the notices. */
function pageNow(): string {
  const shown = shownWords();
  if (shown === FIRST_READ_FAILED) return FAILED_NOTICE;
  if (!formShown()) return `${shown} and ${noticesOnPage()}`;
  const listed = [...document.querySelectorAll("#rp-cust option")]
    .slice(1)
    .map((option) => option.textContent.trim());
  return formWith(listed, noticesOnPage());
}

function expectNow(where: string, wanted: string) {
  expectWords(where, wanted, pageNow());
}

function expectAsked(
  where: string,
  lists: ListServer,
  wanted: Record<ListName, number>,
) {
  const words = ({ Lease, Customer }: Record<ListName, number>) =>
    `the Lease list asked for ${String(Lease)} time(s) and the Customer list ${String(Customer)} time(s)`;
  expectWords(where, words(wanted), words(lists.asked));
}

describe("UX-45 Receive payment: a Lease or Customer list that is missing is never silent", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("TEST-FE-2933 (UX-45) a Lease or Customer list that fails counts as a failed read, with Retry, so no Customer is missing or without a name and a saved payment or the open form stays as it was, and a person without the right to a list gets the form with a notice that names the list, without Retry", async () => {
    const fails: readonly { what: string; names: readonly ListName[] }[] = [
      { what: "the Lease list fails", names: ["Lease"] },
      { what: "the Customer list fails", names: ["Customer"] },
      {
        what: "the Lease list and the Customer list fail",
        names: ["Lease", "Customer"],
      },
    ];
    const setDown = (lists: ListServer, names: readonly ListName[]) => {
      lists.down.clear();
      for (const name of names) lists.down.add(name);
    };
    let where = "";

    for (const { what, names } of fails) {
      // 1. The first load. The Customer of the address owes nothing, so only the Lease list has
      // that Customer.
      let lists = listServer();
      setDown(lists, names);
      await openWithLists(lists, hashForPage("payments", `receive:${SECOND}`));
      where = `the first load, ${what}`;
      expectNow(where, FAILED_NOTICE);
      await pressRetry();
      expectNow(`${where}, Retry fails too`, FAILED_NOTICE);
      setDown(lists, []);
      await pressRetry();
      where = `${where}, then Retry answers`;
      expectNow(where, formWith(EVERYBODY, NO_NOTICE));
      expectTyped(where, "Second Tenant · U101", "", "");

      // 2. The read after a save.
      lists = listServer();
      let server = paymentServer([]);
      await openWithLists(lists, RECEIVE, {
        payments: api({ payable: server.payable, receive: server.receive }),
      });
      expectNow("every list answers", formWith(EVERYBODY, NO_NOTICE));
      await typePayment(TENANT, "400.00");
      setDown(lists, names);
      await sendPayment();
      where = `the read after a save, ${what}`;
      expectNow(where, `"Payment recorded" with RCP260101 and ${SAVED_OLD}`);
      expectSavedFrom(where, "$400.00 from Test Tenant. Receipt RCP260101");
      expectPayments(where, server, 1, 1);
      const another = screen.queryByRole("button", {
        name: pyt("en", "done_again"),
      });
      if (another !== null) fireEvent.click(another);
      await settle();
      where = `${where}, then Receive another payment`;
      expectNow(where, formWith(EVERYBODY, FORM_OLD));
      expectTyped(where, pyt("en", "f_choose"), "", "");

      // 3. The lists are read again while the person types.
      lists = listServer();
      server = paymentServer([]);
      const page = await openWithLists(lists, PAYMENTS_LIST, {
        payments: api({ payable: server.payable, receive: server.receive }),
      });
      lists.hold();
      await page.openAgain();
      await typePayment(TENANT, "400.00");
      setDown(lists, names);
      await lists.release();
      where = `read again while typing, ${what}`;
      const expectForm = (listed: readonly string[], notices: string) => {
        expectNow(where, formWith(listed, notices));
        expectTyped(where, "Test Tenant · U204", "400.00", "100245789");
      };
      expectForm(EVERYBODY, FORM_OLD);

      // 4. Retry fails again, then it answers with a new tenant.
      await pressRetry();
      where = `${where}, Retry fails too`;
      expectForm(EVERYBODY, FORM_OLD);
      lists.people.push({
        id: "customer-new",
        name: "New Tenant",
        unit: "U305",
        owes: false,
      });
      setDown(lists, []);
      await pressRetry();
      where = `${where}, then Retry answers`;
      expectForm([...EVERYBODY, "New Tenant · U305"], NO_NOTICE);
      expectPayments(where, server, 0, 0);

      // 5. The Payments list had the failed read. Receive payment opens from it without a new one.
      lists = listServer();
      setDown(lists, names);
      await openWithLists(lists, PAYMENTS_LIST);
      act(() => {
        openPageInAddress("payments", false, "receive");
      });
      await settle();
      where = `opened from the Payments list, ${what}`;
      expectNow(where, FAILED_NOTICE);
      setDown(lists, []);
      await pressRetry();
      expectNow(`${where}, then Retry answers`, formWith(EVERYBODY, NO_NOTICE));
    }

    // 6. No clear answer and Cancel, then both lists fail: the warning, the form and the result
    // keep the name, and the same press sends the same payment with the same key.
    let lists = listServer();
    const server = paymentServer(["answer lost"]);
    const page = await openWithLists(lists, PAYMENTS_LIST, {
      payments: api({ payable: server.payable, receive: server.receive }),
    });
    lists.hold();
    await page.openAgain();
    await typePayment(TENANT, "400.00");
    await sendPayment();
    await pressInConfirm(pyt("en", "cancel"));
    setDown(lists, ["Lease", "Customer"]);
    await lists.release();
    where = "no clear answer, Cancel, then both lists fail";
    const warning = noticeOf(
      naming(NOT_KNOWN, "$400.00 from Test Tenant"),
      false,
    );
    expectNow(where, formWith(EVERYBODY, `${FORM_OLD}, then ${warning}`));
    expectTyped(where, "Test Tenant · U204", "400.00", "100245789");
    await sendPayment();
    where = `${where}, the same press again`;
    expectNow(where, `"Payment recorded" with RCP260101 and ${SAVED_OLD}`);
    expectSavedFrom(where, "$400.00 from Test Tenant. Receipt RCP260101");
    expectPayments(where, server, 1, 1);

    // 7. A list that the person may not read is not a failed read: the form opens and says which
    // list the account cannot see, and Retry would never help.
    const noRight: readonly {
      what: string;
      rights: readonly string[];
      listed: readonly string[];
      notice: string;
      asked: Record<ListName, number>;
    }[] = [
      {
        what: "no right to Leases",
        rights: [...RECEIVE_RIGHTS, "customers.read"],
        listed: ["Test Guest", "Test Tenant"],
        notice:
          "Your account cannot see Leases, so only Customers with an unpaid Invoice are listed.",
        asked: { Lease: 0, Customer: 1 },
      },
      {
        what: "no right to Customers",
        rights: [...RECEIVE_RIGHTS, "leases.read"],
        listed: ["Customer", "Second Tenant · U101", "Test Tenant · U204"],
        notice:
          'Your account cannot see Customers, so a Customer without a Lease is listed only as "Customer".',
        asked: { Lease: 1, Customer: 0 },
      },
      {
        what: "no right to Leases or Customers",
        rights: RECEIVE_RIGHTS,
        listed: ["Customer", "Customer"],
        notice:
          "Your account cannot see Leases or Customers, so only Customers with an unpaid Invoice are listed, without their names.",
        asked: { Lease: 0, Customer: 0 },
      },
    ];
    for (const { what, rights, listed, notice, asked } of noRight) {
      const form = formWith(listed, noticeOf(notice, false));
      lists = listServer(rights);
      const payments = paymentServer([]);
      await openWithLists(lists, RECEIVE, {
        known: true,
        payments: api({ payable: payments.payable, receive: payments.receive }),
      });
      expectNow(what, form);
      expectAsked(what, lists, asked);
      // The notice is about who can be chosen, so the result does not have it.
      await typePayment(GUEST, "120.00");
      await sendPayment();
      where = `${what}, a payment is saved`;
      expectNow(where, `"Payment recorded" with RCP260101 and ${NO_NOTICE}`);
      expectPayments(where, payments, 1, 1);

      // The app does not know the rights yet, so the page asks for the list and is refused. When
      // the rights arrive, the page reads again by itself, without a press on Retry.
      lists = listServer(rights);
      const late = await openWithLists(lists, RECEIVE);
      where = `${what}, the rights are not known yet`;
      expectNow(where, FAILED_NOTICE);
      expectAsked(where, lists, { Lease: 1, Customer: 1 });
      await late.rightsArrive();
      where = `${what}, the rights arrive after the first read failed`;
      expectNow(where, form);
      expectAsked(where, lists, {
        Lease: 1 + asked.Lease,
        Customer: 1 + asked.Customer,
      });
    }

    // The right to manage Customers is enough to read them.
    lists = listServer([...RECEIVE_RIGHTS, "leases.read", "customers.manage"]);
    await openWithLists(lists, RECEIVE, { known: true });
    where = "the right to manage Customers, not to read them";
    expectNow(where, formWith(EVERYBODY, NO_NOTICE));
    expectAsked(where, lists, { Lease: 1, Customer: 1 });

    // One list may not be read and the other one fails: the notice with Retry comes first.
    lists = listServer([...RECEIVE_RIGHTS, "customers.read"]);
    const both = await openWithLists(lists, PAYMENTS_LIST, { known: true });
    setDown(lists, ["Customer"]);
    await both.openAgain();
    expectNow(
      "no right to Leases, read again, the Customer list fails",
      formWith(
        ["Test Guest", "Test Tenant"],
        `${FORM_OLD}, then ${noticeOf(noRight[0]?.notice ?? "", false)}`,
      ),
    );

    // 8. The Receipt has the name from the Customer list, so a failed Lease list is not a failed
    // read of the names there.
    lists = listServer();
    setDown(lists, ["Lease"]);
    await openWithLists(lists, hashForPage("payments", "receipt:payment-1"), {
      payments: api({
        receipt: vi.fn(() =>
          Promise.resolve({
            paymentId: "payment-1",
            receiptId: "receipt-1",
            receiptNumber: "RCP260045",
            status: "RECEIVED" as const,
            customerId: TENANT,
            receivedAt: "2026-11-05T10:24:00+07:00",
            currency: "USD" as const,
            receivedMinor: 40_000,
            usdCents: 40_000,
            rate: null,
            methodName: "Cash",
            methodCode: "CASH",
            reference: null,
            payerNote: null,
            receivedBy: null,
            left: 0,
            lines: [],
            reprints: [],
            reprintCount: 0,
          }),
        ),
      }),
    });
    const receiptOf = (name: boolean, notice: boolean) =>
      `the Receipt ${name ? "with" : "without"} the name of the Customer and ${notice ? "the" : "no"} notice that the names could not be loaded`;
    const receiptWords = document.body.textContent;
    expectWords(
      "the Receipt, the Lease list fails",
      receiptOf(true, false),
      receiptOf(
        receiptWords.includes("Test Tenant"),
        receiptWords.includes(pyt("en", "rc_names_failed")),
      ),
    );
  });
});

describe("UX-42 Receive payment: the message comes into view when the confirm step closes", () => {
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  it("TEST-FE-2935 (UX-42, UX-45) when the confirm step closes and the form has a message, after Cancel or Escape with a payment that may be saved or because the Invoices changed, the page and the focus go to that message; with no message the focus goes back to the button and the page does not move", async () => {
    const INVOICES_CHANGED = new InvoiceClientError(
      409,
      "RECEIVE_PAYMENT_CHANGED",
      false,
    );
    const REFUSED = new InvoiceClientError(409, "CONFLICT", false);
    const warning = naming(NOT_KNOWN, "$400.00 from Test Tenant");
    /** The words of the message that the form must show, and how the checks name it. */
    let message = { words: "", name: "" };
    // jsdom has no layout and no scrollIntoView: this one keeps where the page was moved to.
    let moves: string[] = [];
    const placeOf = (place: Element | null): string => {
      if (place === null || place === document.body) return "nothing";
      const notice = place.closest(".ui-notice");
      if (
        notice !== null &&
        message.words !== "" &&
        paragraphs(notice, "p") === message.words
      )
        return message.name;
      const name = place.id === "" ? place.textContent.trim() : place.id;
      return `the ${place.tagName.toLowerCase()} ${name}`;
    };
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value(this: Element) {
        moves.push(placeOf(this));
      },
    });

    const expectPlace = (where: string) => {
      const words = (moved: string | undefined, focus: string) =>
        moved !== undefined && moved === focus
          ? `the page and the focus at ${moved}`
          : `the page ${moved === undefined ? "not moved" : `moved to ${moved}`} and the focus on ${focus}`;
      expectWords(
        where,
        message.words === ""
          ? words(undefined, "the button Receive payment")
          : words(message.name, message.name),
        words(moves.at(-1), placeOf(document.activeElement)),
      );
    };

    /** A new form with a payment typed, and its confirm step opened with the button. */
    const openStep = async (sends: Send[]) => {
      cleanup();
      message = { words: "", name: "" };
      const server = paymentServer(sends);
      render(
        <ReceivePayment
          api={api({ payable: server.payable, receive: server.receive })}
          data={TENANTS}
          language="en"
          onSaved={vi.fn()}
          propertyId="property-1"
        />,
      );
      await settle();
      await typePayment(TENANT, "400.00");
      // A browser gives the focus to the button that is pressed; fireEvent does not.
      screen.getByRole("button", { name: /Receive payment/ }).focus();
      await pressOnce();
      expect(screen.queryByRole("dialog"), "the confirm step").not.toBeNull();
      moves = [];
    };
    const send = () => pressInConfirm(pyt("en", "rp_submit"));
    const ways: readonly (readonly [string, () => Promise<void>])[] = [
      ["Cancel", () => pressInConfirm(pyt("en", "cancel"))],
      [
        "Escape",
        async () => {
          fireEvent.keyDown(document, { key: "Escape" });
          await settle();
        },
      ],
    ];

    for (const [way, leave] of ways) {
      // 1. The payment may be saved: the warning stays on the form.
      let where = `no clear answer then ${way}`;
      await openStep(["not arrived"]);
      await send();
      message = { words: warning, name: "the warning" };
      await leave();
      expectNotices(where, warning, false);
      expectPlace(where);

      // 2. No message is left on the form.
      where = `${way} with nothing sent`;
      await openStep([]);
      await leave();
      expectNotices(where, "no notice", false);
      expectPlace(where);

      where = `a refusal then ${way}`;
      await openStep([REFUSED]);
      await send();
      expectNotices(where, pyt("en", "out_refused"), true);
      await leave();
      expectNotices(where, "no notice", false);
      expectPlace(where);
    }

    // 3. The Invoices changed: the step closes by itself.
    let where = "the Invoices changed";
    await openStep([INVOICES_CHANGED]);
    message = {
      words: pyt("en", "out_changed"),
      name: "the message that the Invoices changed",
    };
    await send();
    expectNotices(where, message.words, false);
    expectPlace(where);

    where = "no clear answer, then the Invoices changed";
    await openStep(["not arrived", INVOICES_CHANGED]);
    await send();
    message = {
      words: `${warning} ${STILL_CHANGED}`,
      name: "the warning and the message that the Invoices changed",
    };
    await send();
    expectNotices(where, message.words, false);
    expectPlace(where);
  });
});

const MONEY_QUESTION =
  "Leave this page? A money window is open. Anything not saved yet is lost. If you pressed Save and got no answer, look in Payments before you receive the money again.";

/** Lets the address move: jsdom answers a link and a Back a moment after the press. */
async function moved() {
  await act(async () => {
    await new Promise((done) => {
      setTimeout(done, 20);
    });
  });
}

/** The "Back to ..." link at the top of the page. */
function backLink(): HTMLButtonElement | null {
  return document.querySelector<HTMLButtonElement>("button.ui-crumb");
}

describe("UX-45 Receive payment: Back to ... at the top asks before it leaves", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.removeAttribute("id");
  });

  it("TEST-FE-2941 (UX-45, DL-413) Back to ... at the top of the page asks one question while an amount is typed or a payment may be saved, however the page was opened and also after the person chose to stay; to stay keeps the form, its warning, the address, the name on the link and the key, to leave opens the page that the link names, and with nothing typed or a payment recorded it does not ask", async () => {
    const warning = naming(NOT_KNOWN, "$400.00 from Test Tenant");
    // The app frame has this id. The name of the page that is left is looked for inside it.
    document.body.id = "shell-view";

    let stays = true;
    let asked: string[] = [];
    vi.spyOn(window, "confirm").mockImplementation((question) => {
      asked.push(question ?? "");
      return !stays;
    });

    /** The real page at this address, with a page before it in the history. */
    const start = async (address: string, server: PaymentServer) => {
      cleanup();
      window.history.pushState(null, "", "#/home");
      window.history.pushState(null, "", address);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      await openWithLists(listServer(), address, {
        payments: api({
          payable: server.payable,
          receive: server.receive,
          receipt: vi.fn(() =>
            Promise.resolve({
              paymentId: "payment-1",
              receiptId: "receipt-1",
              receiptNumber: "RCP260045",
              status: "RECEIVED" as const,
              customerId: TENANT,
              receivedAt: "2026-11-05T10:24:00+07:00",
              currency: "USD" as const,
              receivedMinor: 40_000,
              usdCents: 40_000,
              rate: null,
              methodName: "Cash",
              methodCode: "CASH",
              reference: null,
              payerNote: null,
              receivedBy: null,
              left: 0,
              lines: [],
              reprints: [],
              reprintCount: 0,
            }),
          ),
        }),
      });
      await moved();
    };
    const RECEIPT = hashForPage("payments", "receipt:payment-1");
    const ways: readonly {
      how: string;
      open: (server: PaymentServer) => Promise<void>;
      /** What the link says, and the address of the page that it names. */
      label: string;
      to: string;
    }[] = [
      {
        how: "opened directly",
        open: (server) => start(RECEIVE, server),
        label: "Back to Payments",
        to: PAYMENTS_LIST,
      },
      {
        how: "opened by the link on Payments",
        open: async (server) => {
          await start(PAYMENTS_LIST, server);
          fireEvent.click(
            screen.getByRole("link", { name: pyt("en", "rp_title") }),
          );
          await moved();
        },
        label: "Back to Payments",
        to: PAYMENTS_LIST,
      },
      {
        // The app opens the page itself, so the page before it is remembered.
        how: "opened by the app from a Receipt",
        open: async (server) => {
          await start(RECEIPT, server);
          act(() => {
            openPageInAddress("payments", false, "receive");
          });
          await moved();
        },
        label: "Back to Receipt RCP260045",
        to: RECEIPT,
      },
    ];

    const questions = (count: number) =>
      `${String(count)} question${count === 1 ? "" : "s"}`;
    const questionsAsked = () => {
      const others = asked.filter((question) => question !== MONEY_QUESTION);
      return `${questions(asked.length)}${others.length === 0 ? "" : ` with other words ("${others.join('", "')}")`}`;
    };
    const formWords = (
      amount: string,
      notices: string,
      label: string,
      address: string,
    ) =>
      `the form with "${amount}" and ${notices === warning ? "its warning" : notices}, "${label}" and the address ${address}`;
    const pageWords = () =>
      formShown()
        ? formWords(
            (document.getElementById("rp-amt") as HTMLInputElement).value,
            noticesShown(),
            backLink()?.textContent.trim() ?? "no Back link",
            window.location.hash,
          )
        : `the form gone, at the address ${window.location.hash}`;
    const expectStayed = (
      where: string,
      label: string,
      amount = "400.00",
      notices = warning,
    ) => {
      expectWords(
        where,
        `${questions(1)} and ${formWords(amount, notices, label, RECEIVE)}`,
        `${questionsAsked()} and ${pageWords()}`,
      );
    };
    const expectLeft = (where: string, count: number, to: string) => {
      expectWords(
        where,
        `${questions(count)} and the form gone, at the address ${to}`,
        `${questionsAsked()} and ${pageWords()}`,
      );
    };

    /** One way to leave the page, and what the person answers when a question comes. */
    const leaveBy = async (answer: "stay" | "leave", go: () => void) => {
      stays = answer === "stay";
      asked = [];
      go();
      await moved();
    };
    // Only the link of the form: when the form is gone, another page may have such a link too.
    const pressBack = (answer: "stay" | "leave") =>
      leaveBy(answer, () => {
        const link = formShown() ? backLink() : null;
        if (link !== null) fireEvent.click(link);
      });
    const staysFirst: readonly {
      what: string;
      stay: (() => Promise<void>) | null;
    }[] = [
      { what: "", stay: null },
      { what: "the same link", stay: () => pressBack("stay") },
      {
        what: "the browser's Back",
        stay: () =>
          leaveBy("stay", () => {
            window.history.back();
          }),
      },
      {
        what: "a menu link",
        stay: async () => {
          const link = document.createElement("a");
          link.href = hashForPage("units");
          document.body.append(link);
          await leaveBy("stay", () => {
            fireEvent.click(link);
          });
          link.remove();
        },
      },
    ];

    for (const { how, open, label, to } of ways) {
      const openForm = async (sends: Send[] = []) => {
        const server = paymentServer(sends);
        await open(server);
        // The start of each case, not the fault: without it the checks would measure nothing.
        expect(formShown(), `the form, ${how}`).toBe(true);
        expect(backLink()?.textContent.trim(), `the link, ${how}`).toBe(label);
        return server;
      };
      /** No clear answer and Cancel: the payment may be saved, and here it is. */
      const openUnclear = async () => {
        const server = await openForm(["answer lost"]);
        await typePayment(TENANT, "400.00");
        await sendPayment();
        await pressInConfirm(pyt("en", "cancel"));
        expect(noticesShown(), `the warning, ${how}`).toBe(warning);
        return server;
      };

      // 1. A payment may be saved, and the person stays, two times. Then the next press on Receive
      // payment gives the one payment, with its one key.
      let where = `${how}, a payment may be saved, "${label}" then stay`;
      let server = await openUnclear();
      const steps = window.history.length;
      await pressBack("stay");
      expectStayed(where, label);
      // With no remembered page nothing has moved, so the browser history is as it was.
      if (to === PAYMENTS_LIST)
        expectWords(
          where,
          `${String(steps)} steps in the browser history`,
          `${String(window.history.length)} steps in the browser history`,
        );
      await pressBack("stay");
      expectStayed(`${where}, and both once more`, label);
      await sendPayment();
      where = `${where}, then Receive payment again`;
      expectPayments(where, server, 1, 1);
      expectResult(
        where,
        1,
        "$400.00 from Test Tenant. Receipt RCP260101",
        null,
      );

      // 2. The person leaves, at once or after a stay: one question, and the page that the link
      // names. Nothing asks a second time.
      for (const { what, stay } of staysFirst) {
        await openUnclear();
        where = `${how}, a payment may be saved`;
        if (stay !== null) {
          await stay();
          where = `${where}, ${what} then stay`;
          expectStayed(where, label);
        }
        await pressBack("leave");
        expectLeft(`${where}, "${label}" then leave`, 1, to);
      }

      // 3. An amount is only typed.
      await openForm();
      await typePayment(TENANT, "35.00");
      await pressBack("stay");
      where = `${how}, an amount only typed, "${label}"`;
      expectStayed(`${where} then stay`, label, "35.00", "no notice");
      await pressBack("leave");
      expectLeft(`${where} then stay, then leave`, 1, to);

      // 4. Nothing can be lost: nothing is typed, or the payment is recorded.
      await openForm();
      await pressBack("stay");
      expectLeft(`${how}, nothing typed, "${label}"`, 0, to);

      server = await openForm();
      await typePayment(TENANT, "400.00");
      await sendPayment();
      where = `${how}, a payment recorded`;
      expectPayments(where, server, 1, 1);
      await leaveBy("stay", () => {
        fireEvent.click(screen.getByRole("link", { name: pyt("en", "back") }));
      });
      expectLeft(`${where}, "Back"`, 0, PAYMENTS_LIST);
    }
  });
});

/** Everything that shows a button on the Receipt, apart from the rights to the three lists. */
const RECEIPT_RIGHTS = [
  "receipts.reprint",
  "payments.reverse",
  "payments.allocations.reverse",
  "credits.reverse",
];

/**
 * The three lists of the page. As `listServer`, and here the Invoice list can fail or wait too, and
 * it is refused without `invoices.read`.
 */
function threeLists(rights: readonly string[] = ALL_RIGHTS) {
  const lists = listServer([...rights, ...RECEIPT_RIGHTS]);
  const invoices = { asked: 0, down: false };
  let gate: Promise<void> = Promise.resolve();
  let openGate: () => void = () => undefined;
  return {
    ...lists,
    invoices,
    invoiceApi: {
      list: () => {
        invoices.asked += 1;
        return gate.then(() => {
          if (!rights.includes("invoices.read"))
            throw new InvoiceClientError(403, "FORBIDDEN", false);
          if (invoices.down)
            throw new InvoiceClientError(500, "SERVER_ERROR", false);
          return lists.invoiceApi.list();
        });
      },
    },
    /** From now on only these lists fail. */
    fail: (...names: readonly (ListName | "Invoice")[]) => {
      lists.down.clear();
      invoices.down = names.includes("Invoice");
      for (const name of names) if (name !== "Invoice") lists.down.add(name);
    },
    hold: () => {
      lists.hold();
      gate = new Promise((done) => {
        openGate = done;
      });
    },
    release: async () => {
      openGate();
      await lists.release();
    },
  };
}

/** A made-up Receipt of this Customer: an Invoice and its late-payment charge. */
function receiptFor(customerId: string): ReceiptView {
  const line = {
    invoiceId: "inv-old",
    invoiceNumber: "INV260006",
    dueDate: "2026-10-05",
    depositType: null,
  };
  return {
    paymentId: "payment-1",
    receiptId: "receipt-1",
    receiptNumber: "RCP260101",
    status: "RECEIVED",
    customerId,
    receivedAt: "2026-11-05T10:24:00+07:00",
    currency: "USD",
    receivedMinor: 38_830,
    usdCents: 38_830,
    rate: null,
    methodName: "Cash",
    methodCode: "CASH",
    reference: null,
    payerNote: null,
    receivedBy: null,
    left: 0,
    lines: [
      { ...line, kind: "INVOICE", category: "RENT", amount: 35_300 },
      { ...line, kind: "LATE_PAYMENT_CHARGE", category: null, amount: 3_530 },
    ],
    reprints: [],
    reprintCount: 0,
  };
}

/** What the Receipt page of this Customer reads and sends. */
function receiptCalls(customerId: string) {
  return {
    receipt: vi.fn(() => Promise.resolve(receiptFor(customerId))),
    reversePayment: vi.fn(() => Promise.resolve()),
  };
}

const RECEIPT_PAGE = hashForPage("payments", "receipt:payment-1");
const LOADING_NOTICE = `"${pyt("en", "loading")}"`;
const NAME_FAILED = noticeOf(
  "The Customer names could not be loaded, so the Receipt cannot print yet.",
  true,
);
const UNIT_FAILED = noticeOf(
  "The app could not check if this Customer has a Unit, so no Unit is on the Receipt. Press Retry before you print.",
  true,
);
const NAME_NOT_SEEN = noticeOf(
  "Your account cannot see Customers, so the Receipt has no Customer name. You can still print it.",
  false,
);
const UNIT_NOT_SEEN = noticeOf(
  "Your account cannot see Leases. If this Customer has a Unit, it is not on the Receipt. You can still print it.",
  false,
);
const NAME_AND_UNIT_NOT_SEEN = noticeOf(
  "Your account cannot see Leases or Customers, so the Receipt has no Customer name and no Unit. You can still print it.",
  false,
);

/** `name` and `unit`: what stands on the paper; null when it is not there. */
function receiptWords(
  print: "on" | "off",
  name: string | null,
  unit: string | null,
  notices: string,
): string {
  return `Print ${print}, Reprint ${print}, Reverse payment on, ${name === null ? '"—"' : `"${name}"`} and ${unit === null ? "no Unit" : `"${unit}"`} on the paper, and ${notices}`;
}

/** The Receipt as it is on the page now. The lasting note "One Receipt per payment" is left out. */
function receiptNow(): string {
  const payer = document.querySelector("article.doc .parties .v");
  if (payer === null) return `no Receipt, only ${shownWords()}`;
  const name = [...payer.childNodes]
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent ?? "")
    .join("")
    .trim();
  const unit = payer.querySelector("small")?.textContent.trim();
  const button = (label: string) => {
    const found = [...document.querySelectorAll("button")].find(
      (entry) => entry.textContent.trim() === label,
    );
    return `${label.replace(" Receipt", "")} ${found === undefined ? "not there" : found.disabled ? "off" : "on"}`;
  };
  const loading = [...document.querySelectorAll('[role="status"]')].some(
    (element) => element.textContent.trim() === pyt("en", "loading"),
  );
  const notices = [...document.querySelectorAll(".ui-notice:not(.ok)")]
    .filter(
      (notice) =>
        ![pyt("en", "rc_one"), pyt("en", "loading")].includes(
          paragraphs(notice, "p"),
        ),
    )
    .map((notice) =>
      noticeOf(
        paragraphs(notice, "p"),
        [...notice.querySelectorAll("button")].some(
          (entry) => entry.textContent.trim() === pyt("en", "retry"),
        ),
      ),
    );
  const all = [...(loading ? [LOADING_NOTICE] : []), ...notices];
  const buttons = (["rc_print", "rc_reprint", "rc_reverse"] as const).map(
    (key) => button(pyt("en", key)),
  );
  return `${buttons.join(", ")}, "${name}" and ${unit === undefined ? "no Unit" : `"${unit}"`} on the paper, and ${all.length === 0 ? NO_NOTICE : all.join(", then ")}`;
}

function expectReceipt(where: string, wanted: string) {
  expectWords(where, wanted, receiptNow());
}

/** Presses View Receipt on the result, when it is there. */
async function viewReceipt() {
  const link = screen.queryByRole("link", { name: pyt("en", "view_receipt") });
  if (link !== null) fireEvent.click(link);
  await moved();
  await settle();
}

describe("UX-45 the Receipt: a name or a Unit that is missing is never silent", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("TEST-FE-2947 (UX-45) the Receipt does not print while the Customer's name could not be loaded, and a notice with Retry says so; when only the Unit could not be loaded, or the person may not read Customers or Leases, it prints and a notice says what is missing; while a missing name or Unit is being read it says Loading and does not print, and a new read of complete lists changes nothing", async () => {
    const payers = [
      {
        key: "tenant",
        id: TENANT,
        name: "Test Tenant",
        unit: "Unit U204",
        amount: "400.00",
      },
      {
        key: "guest",
        id: GUEST,
        name: "Test Guest",
        unit: null,
        amount: "120.00",
      },
    ] as const;
    const NO_NAME = receiptWords("off", null, null, NAME_FAILED);

    for (const { key, id, name, unit, amount } of payers) {
      const complete = receiptWords("on", name, unit, NO_NOTICE);
      const noUnit = receiptWords("on", name, null, UNIT_FAILED);
      const open = (lists: ReturnType<typeof threeLists>) =>
        openWithLists(lists, RECEIPT_PAGE, {
          known: true,
          payments: api(receiptCalls(id)),
        });
      const who = `the Receipt of ${name}`;

      // 1. The lists are read for the first time.
      let lists = threeLists();
      lists.hold();
      await open(lists);
      let where = `${who}, the lists are being read`;
      expectReceipt(where, receiptWords("off", null, null, LOADING_NOTICE));
      await lists.release();
      expectReceipt(`${who}, every list answers`, complete);

      // 2. The first read fails, Retry fails too, then Retry answers.
      const fails: readonly {
        what: string;
        names: readonly (ListName | "Invoice")[];
        tenant: string;
        guest: string;
        /** The Customer list, or for a tenant the Lease list, gives the name. */
        named: boolean;
      }[] = [
        {
          what: "the Lease list fails",
          names: ["Lease"],
          tenant: noUnit,
          guest: noUnit,
          named: true,
        },
        {
          what: "the Customer list fails",
          names: ["Customer"],
          // The Lease has the name of its tenant.
          tenant: complete,
          guest: NO_NAME,
          named: false,
        },
        {
          what: "the Lease list and the Customer list fail",
          names: ["Lease", "Customer"],
          tenant: NO_NAME,
          guest: NO_NAME,
          named: false,
        },
        {
          what: "the Invoice list fails",
          names: ["Invoice"],
          tenant: NO_NAME,
          guest: NO_NAME,
          named: false,
        },
      ];
      for (const { what, names, named, ...shown } of fails) {
        const wanted = shown[key];
        lists = threeLists();
        lists.fail(...names);
        await open(lists);
        where = `${who}, ${what}`;
        expectReceipt(where, wanted);
        if (wanted !== complete) {
          lists.hold();
          await pressRetry();
          expectReceipt(
            `${where}, Retry runs`,
            receiptWords("off", named ? name : null, null, LOADING_NOTICE),
          );
          await lists.release();
          expectReceipt(`${where}, Retry fails too`, wanted);
          lists.fail();
          await pressRetry();
          expectReceipt(`${where}, then Retry answers`, complete);
        }

        // 3. View Receipt after a payment. The form had every list, so the name is there, and a new
        // read of complete lists shows no "Loading…" and keeps Print on, also for a guest, who has
        // no Unit.
        lists = threeLists();
        const server = paymentServer([]);
        await openWithLists(lists, RECEIVE, {
          known: true,
          payments: api({
            payable: server.payable,
            receive: server.receive,
            ...receiptCalls(id),
          }),
        });
        await typePayment(id, amount);
        lists.hold();
        await sendPayment();
        await viewReceipt();
        where = `${who}, View Receipt after the payment`;
        expectReceipt(`${where} while the lists are read again`, complete);
        lists.fail(...names);
        await lists.release();
        where = `${where}, then ${what}`;
        const old = unit === null ? noUnit : complete;
        expectReceipt(where, old);
        expectPayments(where, server, 1, 1);
        if (old !== complete) {
          lists.hold();
          await pressRetry();
          expectReceipt(`${where}, Retry runs`, complete);
          await lists.release();
          expectReceipt(`${where}, Retry fails too`, old);
          lists.fail();
          await pressRetry();
          expectReceipt(`${where}, then Retry answers`, complete);
        }
      }

      // 4. A list that the person may not read is not asked for, and Retry would never help.
      const noRight: readonly {
        what: string;
        rights: readonly string[];
        asked: Record<ListName, number>;
        tenant: string;
        guest: string;
        /** The other list, which can fail while this one may not be read. */
        other?: ListName;
      }[] = [
        {
          what: "no right to Customers",
          rights: [...RECEIVE_RIGHTS, "leases.read"],
          asked: { Lease: 1, Customer: 0 },
          tenant: complete,
          guest: receiptWords("on", null, null, NAME_NOT_SEEN),
          other: "Lease",
        },
        {
          what: "no right to Leases",
          rights: [...RECEIVE_RIGHTS, "customers.read"],
          asked: { Lease: 0, Customer: 1 },
          tenant: receiptWords("on", name, null, UNIT_NOT_SEEN),
          guest: receiptWords("on", name, null, UNIT_NOT_SEEN),
          other: "Customer",
        },
        {
          what: "no right to Leases or Customers",
          rights: RECEIVE_RIGHTS,
          asked: { Lease: 0, Customer: 0 },
          tenant: receiptWords("on", null, null, NAME_AND_UNIT_NOT_SEEN),
          guest: receiptWords("on", null, null, NAME_AND_UNIT_NOT_SEEN),
        },
      ];
      for (const { what, rights, asked, other, ...shown } of noRight) {
        const wanted = shown[key];
        lists = threeLists(rights);
        await open(lists);
        where = `${who}, ${what}`;
        expectReceipt(where, wanted);
        expectAsked(where, lists, asked);
        if (other === undefined) continue;
        // Retry may bring the name, so the failed read comes first.
        lists = threeLists(rights);
        lists.fail(other);
        await open(lists);
        where = `${where}, and the ${other} list fails`;
        expectReceipt(where, NO_NAME);
        lists.fail();
        await pressRetry();
        expectReceipt(`${where}, then Retry answers`, wanted);
      }
    }
  });
});

/** The Invoice numbers under "Paid for" on the Receipt page, and how many of them are links. */
function invoiceNumbersNow(): string {
  const card = document.getElementById("h-mt")?.closest("section");
  const numbers = card?.textContent.match(/INV260006/g)?.length ?? 0;
  const links = card?.querySelectorAll("a").length ?? 0;
  return `${String(numbers)} Invoice number(s) under Paid for, ${String(links)} of them a link`;
}

describe("UX-45 Receive payment and the Receipt: a person who may not read Invoices", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("TEST-FE-2949 (UX-45) a person who may record payments but not read Invoices gets the form with the Customers who have a Lease and a notice without Retry, only the notice when nobody can be listed, sends the same payment as a person with the right, and prints the Receipt, where an Invoice number is no link; a failed Invoice list still says that it could not be loaded", async () => {
    const RECEIVE_ONLY = RECEIVE_RIGHTS.filter(
      (right) => right !== "invoices.read",
    );
    const TENANTS_ONLY = formWith(
      ["Second Tenant · U101", "Test Tenant · U204"],
      noticeOf(
        "Your account cannot see Invoices, so only Customers with a Lease are listed. For another Customer, ask the Owner for the right to see Invoices.",
        false,
      ),
    );
    const NOBODY = `no form and ${noticeOf(
      "Your account cannot see Invoices or Leases, so no Customer can be listed here. Ask the Owner for the right to see one of them.",
      false,
    )}`;
    const COMPLETE = receiptWords("on", "Test Tenant", "Unit U204", NO_NOTICE);
    const NO_LINKS = "2 Invoice number(s) under Paid for, 0 of them a link";

    /** Receive payment as it is now. Without the form the title and the Back link do not count. */
    const receiveNow = () =>
      formShown() ||
      shownWords() === FIRST_READ_FAILED ||
      screen.queryByText(pyt("en", "done_pay_t")) !== null
        ? pageNow()
        : `no form and ${noticesOnPage()}`;
    const expectReceive = (where: string, wanted: string) => {
      expectWords(where, wanted, receiveNow());
    };
    const expectInvoicesAsked = (
      where: string,
      lists: ReturnType<typeof threeLists>,
      times: number,
    ) => {
      const words = (count: number) =>
        `the Invoice list asked for ${String(count)} time(s)`;
      expectWords(where, words(times), words(lists.invoices.asked));
    };
    const receiptPayments = () => api(receiptCalls(TENANT));

    // 1. Who is listed, and the Receipt, also when the rights arrive after the first read.
    for (const { what, rights, receive, receipt } of [
      {
        what: "no right to Invoices",
        rights: ["leases.read", "customers.read"],
        receive: TENANTS_ONLY,
        receipt: COMPLETE,
      },
      {
        // The Lease has the name of its tenant.
        what: "no right to Invoices or Customers",
        rights: ["leases.read"],
        receive: TENANTS_ONLY,
        receipt: COMPLETE,
      },
      {
        what: "no right to Invoices or Leases",
        rights: ["customers.read"],
        receive: NOBODY,
        receipt: receiptWords("on", "Test Tenant", null, UNIT_NOT_SEEN),
      },
      {
        what: "no right to Invoices, Leases or Customers",
        rights: [],
        receive: NOBODY,
        receipt: receiptWords("on", null, null, NAME_AND_UNIT_NOT_SEEN),
      },
    ]) {
      const all = [...RECEIVE_ONLY, ...rights];
      let lists = threeLists(all);
      await openWithLists(lists, RECEIVE, { known: true });
      expectReceive(what, receive);
      expectInvoicesAsked(what, lists, 0);

      lists = threeLists(all);
      let late = await openWithLists(lists, RECEIVE);
      let where = `${what}, the rights are not known yet`;
      expectReceive(where, FAILED_NOTICE);
      await late.rightsArrive();
      where = `${what}, the rights arrive after the first read failed`;
      expectReceive(where, receive);
      expectInvoicesAsked(where, lists, 1);

      lists = threeLists(all);
      await openWithLists(lists, RECEIPT_PAGE, {
        known: true,
        payments: receiptPayments(),
      });
      where = `the Receipt, ${what}`;
      expectReceipt(where, receipt);
      expectWords(where, NO_LINKS, invoiceNumbersNow());
      expectInvoicesAsked(where, lists, 0);

      lists = threeLists(all);
      late = await openWithLists(lists, RECEIPT_PAGE, {
        payments: receiptPayments(),
      });
      await late.rightsArrive();
      where = `${where}, the rights arrive after the first read failed`;
      expectReceipt(where, receipt);
      expectWords(where, NO_LINKS, invoiceNumbersNow());
      expectInvoicesAsked(where, lists, 1);
    }

    // 2. A payment, with the ticks of the app and with ticks by hand: the same is sent with and
    // without the right, and its Receipt prints.
    const WHEN = nowText(new Date(Date.now() - 3_600_000));
    const pay = async (rights: readonly string[], byHand: boolean) => {
      const server = paymentServer([]);
      await openWithLists(threeLists(rights), RECEIVE, {
        known: true,
        payments: api({
          payable: server.payable,
          receive: server.receive,
          ...receiptCalls(TENANT),
        }),
      });
      if (!formShown()) return "nothing, because there is no form";
      await typePayment(TENANT, "400.00");
      type("rp-when", WHEN);
      // Without the newest Invoice the ticks are $388.30, and the app fills that amount in.
      if (byHand) fireEvent.click(tickBox(2));
      await sendPayment();
      return JSON.stringify(
        server.receive.mock.calls.map(([, input]) => input),
      );
    };
    for (const byHand of [false, true]) {
      const wanted = await pay(ALL_RIGHTS, byHand);
      // The start of the case, not the fault: without it nothing would be compared.
      expect(wanted).toContain(byHand ? '"NAMED"' : '"OLDEST_FIRST"');
      const found = await pay(
        [...RECEIVE_ONLY, "leases.read", "customers.read"],
        byHand,
      );
      let where = `no right to Invoices, a payment with ${byHand ? "ticks by hand" : "the ticks of the app"}`;
      expectWords(where, `sent ${wanted}`, `sent ${found}`);
      expectReceive(
        where,
        `"Payment recorded" with RCP260101 and ${NO_NOTICE}`,
      );
      await viewReceipt();
      where = `${where}, then View Receipt`;
      expectReceipt(where, COMPLETE);
      expectWords(where, NO_LINKS, invoiceNumbersNow());
    }

    // 3. A failed read is still a failed read, with Retry.
    let lists = threeLists([...RECEIVE_ONLY, "leases.read", "customers.read"]);
    lists.fail("Lease");
    await openWithLists(lists, RECEIVE, { known: true });
    let where = "no right to Invoices, the Lease list fails";
    expectReceive(where, FAILED_NOTICE);
    lists.fail();
    await pressRetry();
    expectReceive(`${where}, then Retry answers`, TENANTS_ONLY);

    lists = threeLists();
    lists.fail("Invoice");
    await openWithLists(lists, RECEIVE, { known: true });
    where = "the right to Invoices, the Invoice list fails";
    expectReceive(where, FAILED_NOTICE);
    lists.fail();
    await pressRetry();
    expectReceive(
      `${where}, then Retry answers`,
      formWith(EVERYBODY, NO_NOTICE),
    );

    // 4. With the right, an Invoice number on the Receipt is a link.
    await openWithLists(threeLists(), RECEIPT_PAGE, {
      known: true,
      payments: receiptPayments(),
    });
    where = "the Receipt, the right to Invoices";
    expectReceipt(where, COMPLETE);
    expectWords(
      where,
      "2 Invoice number(s) under Paid for, 2 of them a link",
      invoiceNumbersNow(),
    );
  });
});

describe("UX-45 the Receipt: a person who may read neither Customers nor Leases", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("TEST-FE-2985 (UX-45) a person who may read neither Customers nor Leases can print the Receipt while the Invoices are read for the first time and after that read failed, with the notice that says what is missing and without Retry; while the rights are not known, and for a person who may read one of the two lists or both, it still does not print then", async () => {
    const LOADING = receiptWords("off", null, null, LOADING_NOTICE);
    const NO_NAME = receiptWords("off", null, null, NAME_FAILED);
    const NEITHER = receiptWords("on", null, null, NAME_AND_UNIT_NOT_SEEN);

    for (const [id, name, amount] of [
      [TENANT, "Test Tenant", "400.00"],
      [GUEST, "Test Guest", "120.00"],
    ] as const) {
      const who = `the Receipt of ${name}`;
      const open = (lists: ReturnType<typeof threeLists>, known = true) =>
        openWithLists(lists, RECEIPT_PAGE, {
          known,
          payments: api(receiptCalls(id)),
        });

      // 1. What stays as it is: a read may still bring the name.
      for (const [what, more] of [
        ["the right to both", ["leases.read", "customers.read"]],
        ["only the right to Leases", ["leases.read"]],
        ["only the right to Customers", ["customers.read"]],
        ["only the right to manage Customers", ["customers.manage"]],
      ] as const) {
        const lists = threeLists([...RECEIVE_RIGHTS, ...more]);
        lists.hold();
        await open(lists);
        const where = `${who}, ${what}`;
        expectReceipt(`${where}, the first read runs`, LOADING);
        lists.fail("Invoice");
        await lists.release();
        expectReceipt(`${where}, the Invoice list fails`, NO_NAME);
      }

      // 2. Neither right: no read could bring the name or the Unit.
      const neither = `${who}, no right to Leases or Customers`;
      let lists = threeLists(RECEIVE_RIGHTS);
      lists.hold();
      await open(lists);
      expectReceipt(`${neither}, the first read runs`, NEITHER);
      lists.fail("Invoice");
      await lists.release();
      expectReceipt(`${neither}, the Invoice list fails`, NEITHER);
      expectAsked(neither, lists, { Lease: 0, Customer: 0 });

      lists = threeLists(RECEIVE_RIGHTS);
      lists.hold();
      await open(lists);
      await lists.release();
      expectReceipt(`${neither}, the first read works`, NEITHER);

      // The app reads the rights a moment after the sign-in.
      lists = threeLists(RECEIVE_RIGHTS);
      lists.hold();
      const late = await open(lists, false);
      expectReceipt(`${neither}, the rights are not known yet`, LOADING);
      await late.rightsArrive();
      expectReceipt(`${neither}, the rights arrive, a read runs`, NEITHER);
      lists.fail("Invoice");
      await lists.release();
      expectReceipt(`${neither}, the rights arrive, the read fails`, NEITHER);

      // View Receipt after a payment: the page had its data, and reads again.
      lists = threeLists(RECEIVE_RIGHTS);
      const server = paymentServer([]);
      await openWithLists(lists, RECEIVE, {
        known: true,
        payments: api({
          payable: server.payable,
          receive: server.receive,
          ...receiptCalls(id),
        }),
      });
      await typePayment(id, amount);
      lists.hold();
      await sendPayment();
      await viewReceipt();
      const later = `${neither}, View Receipt after the payment`;
      expectReceipt(`${later}, a later read runs`, NEITHER);
      lists.fail("Invoice");
      await lists.release();
      expectReceipt(`${later}, a later read fails`, NEITHER);
    }
  });
});

describe("UX-45 the lists of the Payments page after a reversal", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("TEST-FE-2993 (UX-45) after a saved reversal, after Cancel or Escape of Reverse payment with no clear answer or a conflict, and after Retry of the Receipt's own read that follows, the lists of the Payments page are read again, so a guest without a Lease whose Invoice is owed again can be chosen on Receive payment; the old names stay meanwhile, a failed read says so with Retry, and a reprint or another refusal reads no list", async () => {
    vi.spyOn(window, "print").mockImplementation(() => undefined);
    const WITHOUT_GUEST = EVERYBODY.filter((name) => name !== "Test Guest");
    const REVERSED_NOTICE = noticeOf(
      "This payment was reversed. The Receipt stays with its number; the money pays nothing.",
      false,
    );
    const NOT_READ = noticeOf(
      "This payment is reversed. Do not reverse it again. The Receipt could not be loaded again, so it cannot print yet.",
      true,
    );

    /** One press of Reverse payment or Reprint: what the server does, and what comes back. */
    interface Press {
      how: string;
      /** Left out: the press is saved and says so. */
      error?: InvoiceClientError;
      /** The payment is reversed from then on, by this press or by another person. */
      reversed: boolean;
    }
    const refused = (how: string, status: number, code: string): Press => ({
      how,
      error: new InvoiceClientError(status, code, false),
      reversed: false,
    });
    const SAVED: Press = { how: "saved", reversed: true };
    const LOST: Press = {
      how: "no clear answer, but it is saved",
      error: NO_NETWORK,
      reversed: true,
    };
    const NOT_ARRIVED: Press = {
      how: "no clear answer",
      error: NO_NETWORK,
      reversed: false,
    };
    const CONFLICT = refused("a conflict", 409, "CONFLICT");
    const REVERSED_BY_ANOTHER: Press = {
      ...CONFLICT,
      how: "a conflict, because another person reversed it",
      reversed: true,
    };
    const NO_RIGHT = refused("a 403", 403, "FORBIDDEN");

    /**
     * The Receipt of this Customer on the real page. The guest owed one Invoice, and this payment
     * paid it in full: the Invoice list has it as unpaid only when the payment is reversed.
     */
    const openReceipt = async (
      customer: string,
      rights: readonly string[] = ALL_RIGHTS,
      receiptFails = false,
    ) => {
      const lists = threeLists(rights);
      const guest = lists.people.find(({ id }) => id === GUEST);
      if (guest === undefined) throw new Error("no guest in the lists");
      guest.owes = false;
      const server = { reversed: false, receiptFails };
      const next: Press[] = [];
      const handle = () => {
        const press = next.shift();
        if (press === undefined)
          return Promise.reject(new Error("a press that the test does not do"));
        if (press.reversed) {
          server.reversed = true;
          if (customer === GUEST) guest.owes = true;
        }
        return press.error === undefined
          ? Promise.resolve()
          : Promise.reject(press.error);
      };
      const receipt = vi.fn<PaymentsApi["receipt"]>(() => {
        if (server.receiptFails)
          return Promise.reject(
            new InvoiceClientError(500, "SERVER_ERROR", false),
          );
        const view = receiptFor(customer);
        return Promise.resolve<ReceiptView>(
          server.reversed ? { ...view, status: "REVERSED", lines: [] } : view,
        );
      });
      await openWithLists(lists, RECEIPT_PAGE, {
        known: true,
        payments: api({
          receipt,
          reprint: vi.fn<PaymentsApi["reprint"]>(handle),
          reversePayment:
            vi.fn<NonNullable<PaymentsApi["reversePayment"]>>(handle),
        }),
      });
      return {
        lists,
        server,
        receipt,
        /** Opens the window of this step and presses its button, one time for each of `presses`. */
        press: async (
          step: "Reverse payment" | "Reprint",
          ...presses: Press[]
        ) => {
          fireEvent.click(screen.getByRole("button", { name: step }));
          await settle();
          for (const press of presses) {
            next.push(press);
            const [id, reason] =
              step === "Reprint"
                ? ["rp-reason", "reason_lost"]
                : ["rv-reason", "rv_wrong_amount"];
            const field = document.getElementById(id);
            if (field instanceof HTMLSelectElement && !field.disabled)
              type(id, reason);
            await pressInConfirm(step);
          }
        },
      };
    };
    type Page = Awaited<ReturnType<typeof openReceipt>>;

    const leave = async (how: "Cancel" | "Escape") => {
      if (how === "Cancel") await pressInConfirm(pyt("en", "cancel"));
      else {
        fireEvent.keyDown(document, { key: "Escape" });
        await settle();
      }
    };
    /** What is wrong, one line for each fault; `report` makes one failure of them. */
    let faults: string[] = [];
    const check = (where: string, wanted: string, found: string) => {
      if (found !== wanted)
        faults.push(`${where}: expected ${wanted}; found ${found}`);
    };
    const report = (part: string) => {
      expect
        .soft(faults.length, `${part}, the faults:\n${faults.join("\n")}\n`)
        .toBe(0);
      faults = [];
    };
    const seesReceipt = (where: string, wanted: string) => {
      check(where, wanted, receiptNow());
    };
    const seesForm = (
      where: string,
      listed: readonly string[],
      notices = NO_NOTICE,
    ) => {
      check(where, formWith(listed, notices), pageNow());
    };
    /** How often each list was asked for; a list that the person may not read is never asked for. */
    const seesLists = (
      where: string,
      { lists }: Page,
      times: number,
      rights: readonly string[] = ALL_RIGHTS,
    ) => {
      for (const [name, right, asked] of [
        ["Invoice", "invoices.read", lists.invoices.asked],
        ["Lease", "leases.read", lists.asked.Lease],
        ["Customer", "customers.read", lists.asked.Customer],
      ] as const)
        check(
          where,
          `the ${name} list asked for ${String(rights.includes(right) ? times : 0)} time(s)`,
          `the ${name} list asked for ${String(asked)} time(s)`,
        );
    };
    /** Receive payment, opened from the Receipt. */
    const openReceive = async () => {
      act(() => {
        openPageInAddress("payments", false, "receive");
      });
      await settle();
    };
    const reversedWords = (
      print: "on" | "off",
      name: string | null,
      unit: string | null,
      notices: string,
    ) =>
      receiptWords(print, name, unit, notices).replace(
        "Reverse payment on",
        "Reverse payment not there",
      );

    // 1. What stays as it is: a reprint and every other refusal change nothing in the lists.
    for (const press of [
      NO_RIGHT,
      refused("a closed Final Settlement", 409, "FINAL_SETTLEMENT_CLOSED"),
      refused("moved money", 409, "ALLOCATION_MOVED"),
      refused("a payment in use", 409, "PAYMENT_REVERSAL_BLOCKED"),
    ]) {
      const page = await openReceipt(GUEST);
      await page.press("Reverse payment", press);
      await leave("Cancel");
      seesLists(`after ${press.how} in Reverse payment, then Cancel`, page, 1);
    }
    const readsOfReceipt = (
      where: string,
      { receipt }: Page,
      times: number,
    ) => {
      check(
        where,
        `${String(times)} read(s) of the Receipt`,
        `${String(receipt.mock.calls.length)} read(s) of the Receipt`,
      );
    };
    let page = await openReceipt(GUEST);
    page.server.receiptFails = true;
    await page.press("Reprint", { how: "saved", reversed: false });
    seesLists("after a saved reprint", page, 1);
    page.server.receiptFails = false;
    await pressRetry();
    seesLists("after a saved reprint and Retry", page, 1);
    readsOfReceipt("after a saved reprint and Retry", page, 3);
    page = await openReceipt(GUEST);
    page.server.receiptFails = true;
    await page.press("Reprint", NOT_ARRIVED);
    await leave("Cancel");
    page.server.receiptFails = false;
    await pressRetry();
    seesLists("after a reprint with no answer, Cancel and Retry", page, 1);
    readsOfReceipt("after a reprint with no answer, Cancel and Retry", page, 3);
    page = await openReceipt(GUEST, ALL_RIGHTS, true);
    page.server.receiptFails = false;
    await pressRetry();
    seesReceipt(
      "the first read of the Receipt fails, then Retry works",
      receiptWords("on", "Test Guest", null, NO_NOTICE),
    );
    seesLists("after Retry of the first read of the Receipt", page, 1);
    readsOfReceipt("after Retry of the first read of the Receipt", page, 2);
    // The start of the cases below: the guest owes nothing, so nobody can choose the guest.
    await openReceive();
    seesForm("the guest paid everything", WITHOUT_GUEST);
    report("The steps that read no list");

    // 2. When the lists are read again, and who can be chosen on Receive payment afterwards.
    const cases: [presses: Press[], how: "Cancel" | "Escape" | null][] = [
      [[SAVED], null],
      [[NOT_ARRIVED, SAVED], null],
      [[LOST], "Cancel"],
      [[LOST], "Escape"],
      [[NOT_ARRIVED], "Cancel"],
      [[LOST, NO_RIGHT], "Cancel"],
      [[CONFLICT], "Cancel"],
      [[REVERSED_BY_ANOTHER], "Cancel"],
      [[REVERSED_BY_ANOTHER], "Escape"],
    ];
    for (const [presses, how] of cases) {
      const words = presses.map((press) => press.how).join(" and then ");
      let where =
        presses[0] === SAVED ? "after a saved reversal" : `after ${words}`;
      page = await openReceipt(GUEST);
      await page.press("Reverse payment", ...presses);
      if (how !== null) {
        seesLists(`${where}, the window is open`, page, 1);
        await leave(how);
        where = `${where}, then ${how}`;
      }
      seesLists(where, page, 2);
      await openReceive();
      seesForm(
        `${where}, Receive payment`,
        page.server.reversed ? EVERYBODY : WITHOUT_GUEST,
      );
    }
    report("The lists after Reverse payment");

    // 3. The lists that the person may not read are not asked for.
    const NO_CUSTOMERS = [...RECEIVE_RIGHTS, "leases.read"];
    for (const rights of [
      NO_CUSTOMERS,
      [...RECEIVE_RIGHTS, "customers.read"],
      ALL_RIGHTS.filter((right) => right !== "invoices.read"),
    ]) {
      page = await openReceipt(GUEST, rights);
      await page.press("Reverse payment", SAVED);
      seesLists(
        `after a saved reversal, with the rights ${rights.filter((right) => /^(?:invoices|leases|customers)\./.test(right)).join(" and ")}`,
        page,
        2,
        rights,
      );
    }
    report("The lists that the person may read");

    // 4. The old names stay while the lists are read again. Receive payment opens with the old
    // list; the guest appears by itself, and what was typed stays.
    for (const [id, name, unit] of [
      [GUEST, "Test Guest", null],
      [TENANT, "Test Tenant", "Unit U204"],
    ] as const) {
      page = await openReceipt(id);
      page.lists.hold();
      await page.press("Reverse payment", SAVED);
      const reversed = reversedWords("on", name, unit, REVERSED_NOTICE);
      const where = `the Receipt of ${name} after a saved reversal`;
      seesReceipt(`${where}, the lists are read again`, reversed);
      await page.lists.release();
      seesReceipt(`${where}, the lists are read`, reversed);
    }
    page = await openReceipt(GUEST);
    page.lists.hold();
    await page.press("Reverse payment", SAVED);
    await openReceive();
    let where = "Receive payment opened while the lists are read again";
    seesForm(where, WITHOUT_GUEST);
    await typePayment(TENANT, "35.00");
    await page.lists.release();
    where = `${where}, then they answer`;
    seesForm(where, EVERYBODY);
    expectTyped(where, "Test Tenant · U204", "35.00", "100245789");
    report("The page while the lists are read again");

    // 5. The read of the lists fails, for each person who can see another thing missing.
    for (const { what, id, rights, failed, works } of [
      {
        what: "a guest with a name",
        id: GUEST,
        rights: ALL_RIGHTS,
        failed: reversedWords(
          "on",
          "Test Guest",
          null,
          `${UNIT_FAILED}, then ${REVERSED_NOTICE}`,
        ),
        works: reversedWords("on", "Test Guest", null, REVERSED_NOTICE),
      },
      {
        what: "a guest, and no right to Customers",
        id: GUEST,
        rights: NO_CUSTOMERS,
        failed: reversedWords(
          "off",
          null,
          null,
          `${NAME_FAILED}, then ${REVERSED_NOTICE}`,
        ),
        works: reversedWords(
          "on",
          null,
          null,
          `${NAME_NOT_SEEN}, then ${REVERSED_NOTICE}`,
        ),
      },
      {
        what: "a tenant",
        id: TENANT,
        rights: ALL_RIGHTS,
        failed: reversedWords(
          "on",
          "Test Tenant",
          "Unit U204",
          REVERSED_NOTICE,
        ),
        works: reversedWords("on", "Test Tenant", "Unit U204", REVERSED_NOTICE),
      },
    ]) {
      where = `after a saved reversal, the lists fail, ${what}`;
      page = await openReceipt(id, rights);
      page.lists.fail("Lease");
      await page.press("Reverse payment", SAVED);
      seesReceipt(where, failed);
      page.lists.fail();
      await pressRetry();
      seesReceipt(`${where}, then Retry`, works);
      // A tenant has no Retry there: nothing is missing.
      seesLists(`${where}, then Retry`, page, failed === works ? 2 : 3, rights);
    }
    page = await openReceipt(GUEST);
    page.lists.fail("Invoice");
    await page.press("Reverse payment", SAVED);
    await openReceive();
    where = "after a saved reversal, the lists fail, Receive payment";
    seesForm(where, WITHOUT_GUEST, FORM_OLD);
    page.lists.fail();
    await pressRetry();
    seesForm(`${where}, then Retry`, EVERYBODY);
    report("The lists fail after a reversal");

    // 6. The Receipt and the lists fail at one moment: each notice has its own Retry, and the
    // Retry of the Receipt reads the lists again too.
    page = await openReceipt(GUEST);
    page.lists.fail("Lease");
    page.server.receiptFails = true;
    await page.press("Reverse payment", SAVED);
    where = "after a saved reversal, the Receipt and the lists fail";
    seesReceipt(
      where,
      reversedWords(
        "off",
        "Test Guest",
        null,
        [NOT_READ, UNIT_FAILED, REVERSED_NOTICE].join(", then "),
      ),
    );
    page.lists.fail();
    page.server.receiptFails = false;
    await pressRetry();
    where = `${where}, then Retry of the Receipt`;
    seesReceipt(
      where,
      reversedWords("on", "Test Guest", null, REVERSED_NOTICE),
    );
    seesLists(where, page, 3);
    await openReceive();
    seesForm(`${where}, Receive payment`, EVERYBODY);

    // The same after Cancel, when only the Receipt fails.
    for (const press of [LOST, REVERSED_BY_ANOTHER]) {
      page = await openReceipt(GUEST);
      await page.press("Reverse payment", press);
      page.server.receiptFails = true;
      await leave("Cancel");
      page.server.receiptFails = false;
      await pressRetry();
      where = `after ${press.how}, Cancel, and Retry of the Receipt`;
      seesLists(where, page, 3);
      readsOfReceipt(where, page, 3);
    }
    report("Retry of the Receipt's own read after a reversal");
  });
});
