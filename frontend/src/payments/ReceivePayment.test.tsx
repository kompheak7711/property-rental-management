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

import { InvoiceClientError } from "../invoiceClient";
import type { InvoicesData } from "../invoices/invoicesData";
import {
  type PayableItem,
  payProblem,
  paysOf,
  pickedTotal,
  planFor,
} from "./payFor";
import type {
  PaymentsApi,
  ReceiveInput,
  ReceiveResult,
} from "./paymentsClient";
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
