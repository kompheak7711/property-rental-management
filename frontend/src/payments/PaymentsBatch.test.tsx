// UI v81 module batch 2 (Payments, owner 12/11/2026 07:41 "if all pass, start payment"): Receive
// payment and the Receipt page are on the shared page layout, with the side column of design
// v81 (the payer's Customer card; "Exchange rate for riel"). TEST-FE-2128 to 2134. Layout and
// display only: what the form checks and sends is covered by ReceivePayment.test.tsx.

import { readFileSync } from "node:fs";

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

import {
  type CustomerApi,
  type CustomerDetail,
  CustomerRequestError,
  CustomerUnavailableError,
} from "../customerClient";
import {
  type CustomerLedgerApi,
  CustomerLedgerError,
  type LedgerReply,
} from "../customerLedgerClient";
import type { InvoicesData } from "../invoices/invoicesData";
import type { LeaseResource } from "../leaseClient";
import { lt } from "../leases/text";
import {
  ExportGoneError,
  ExportRefusedError,
  ReportsNotAllowedError,
  ReportsUnavailableError,
} from "../reportsClient";
import { FormLayout } from "../shell/layouts";
import { PayerCard, type PayerCardReads } from "./PayerCard";
import type { PayableItem } from "./payFor";
import {
  createPaymentsApi,
  type PaymentsApi,
  type ReceiptView,
  type ReceiveResult,
} from "./paymentsClient";
import { ReceiptPage } from "./ReceiptPage";
import { ReceivePayment, rielFor } from "./ReceivePayment";
import { markedUp, percentOf, RielRateCard, rielProduct } from "./RielRateCard";
import { pyt } from "./text";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const LIM = "customer-lim";
const DARA = "customer-dara";
const GUEST = "customer-guest";

const lease = (overrides: Partial<LeaseResource>): LeaseResource =>
  ({
    lease_id: "lease-lim",
    status: "SIGNED",
    end_date: null,
    predecessor_lease_id: null,
    ...overrides,
  }) as LeaseResource;

const DATA: InvoicesData = {
  invoices: [],
  names: new Map([
    [LIM, "Lim Sophal"],
    [DARA, "Dara Kim"],
    [GUEST, "Hun Sovann"],
  ]),
  phones: new Map(),
  leaseUnits: new Map(),
  customerUnits: new Map([
    [LIM, "U204"],
    [DARA, "U101"],
    [GUEST, "U402"],
  ]),
  customerLeases: new Map([
    [LIM, "lease-lim"],
    [DARA, "lease-dara"],
  ]),
  leases: [
    lease({ lease_id: "lease-lim" }),
    // Ends within the month after today: "Ending soon".
    lease({ lease_id: "lease-dara", end_date: "2026-11-20" }),
  ],
  capabilities: [],
};

const ITEMS: PayableItem[] = [
  {
    kind: "INVOICE",
    id: "inv-old",
    invoiceId: "inv-old",
    invoiceNumber: "INV260006",
    category: "RENT",
    dueDate: "2026-10-05",
    owed: 35_000,
  },
  {
    kind: "LATE_PAYMENT_CHARGE",
    id: "charge-1",
    invoiceId: "inv-old",
    invoiceNumber: "INV260006",
    category: null,
    dueDate: "2026-10-05",
    owed: 3_500,
  },
];

function reads(overrides: Partial<PayerCardReads> = {}) {
  const get = vi.fn<CustomerApi["get"]>((id) =>
    Promise.resolve({
      customer_id: id,
      legal_name: DATA.names.get(id) ?? "",
      phone_number: "012 345 678",
      active: true,
    } as CustomerDetail),
  );
  const read = vi.fn<CustomerLedgerApi["read"]>().mockResolvedValue({
    section: "history",
    items: [],
    position: { credit_usd_cents: "2500", total_owed_usd_cents: "38500" },
  } as unknown as LedgerReply);
  const customerPaidOnTime = vi
    .fn()
    .mockResolvedValue({ on_time: 9, invoice_count: 11 });
  const card: PayerCardReads = {
    customerApi: { get },
    ledgerApi: { read },
    actorId: "actor-1",
    reports: { customerPaidOnTime },
    mayCustomers: true,
    mayInvoices: true,
    ...overrides,
  };
  return { card, get, read, customerPaidOnTime };
}

function paymentsApi(overrides: Partial<PaymentsApi> = {}): PaymentsApi {
  return {
    payable: vi.fn((_property: string, customer: string) =>
      Promise.resolve(customer === LIM ? ITEMS : []),
    ),
    methods: vi.fn(() =>
      Promise.resolve([
        { id: "method-cash", code: "CASH", displayName: "Cash" },
      ]),
    ),
    khrRate: vi.fn(() => Promise.resolve(null)),
    receive: vi.fn(() => Promise.reject(new Error("not used"))),
    confirm: vi.fn(() => Promise.reject(new Error("not used"))),
    summary: vi.fn(() => Promise.reject(new Error("not used"))),
    receipt: vi.fn(() => Promise.reject(new Error("not used"))),
    reprint: vi.fn(() => Promise.resolve()),
    lateCharge: vi.fn(() => Promise.resolve(null)),
    reduceLateCharge: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
}

const RECEIPT: ReceiptView = {
  paymentId: "p-1",
  receiptId: "r-1",
  receiptNumber: "RCP260045",
  status: "RECEIVED",
  customerId: LIM,
  receivedAt: "2026-11-12T03:38:00+00:00",
  currency: "USD",
  receivedMinor: 73_567,
  usdCents: 73_567,
  rate: null,
  methodName: "Cash",
  methodCode: "CASH",
  reference: null,
  payerNote: null,
  receivedBy: "Chan Sophea",
  left: 0,
  lines: [
    {
      kind: "INVOICE",
      invoiceId: "inv-20",
      invoiceNumber: "INV260020",
      category: "RENT",
      dueDate: "2026-11-17",
      depositType: null,
      amount: 33_567,
    },
    {
      kind: "DEPOSIT",
      invoiceId: null,
      invoiceNumber: null,
      category: null,
      dueDate: null,
      depositType: "SECURITY",
      amount: 40_000,
    },
  ],
  reprints: [],
  reprintCount: 0,
} as ReceiptView;

describe("UI v81 module batch 2: Receive payment on the shared page layout", () => {
  it("TEST-FE-2128 Receive payment has Back to Payments on top, the title as the page's heading and one form named by it; the payer's Customer card and the riel rate card sit beside the form, and the Customer card comes only with a chosen Customer", async () => {
    const { card, get } = reads();
    render(
      <ReceivePayment
        api={paymentsApi()}
        data={DATA}
        language="en"
        now={new Date("2026-11-12T03:00:00Z")}
        onSaved={vi.fn()}
        payerCard={card}
        propertyId="property-1"
      />,
    );
    // The Back link is the first thing of the page head, above the title.
    const head = document.querySelector("header.ui-pagehead");
    const back = screen.getByRole("button", { name: "Back to Payments" });
    expect(head?.firstElementChild).toBe(back);
    expect(
      screen.getByRole("heading", { level: 1, name: "Receive payment" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^Record money only after it has arrived/),
    ).toHaveClass("ui-pagehead-sub");

    // One form, named as the page; the fields card on the left and the side column on the right.
    const form = screen.getByRole("form", { name: "Receive payment" });
    expect(form).toHaveClass("ui-formlayout");
    const side = form.querySelector(".ui-formlayout-side");
    expect(side).not.toBeNull();
    const rate = screen.getByRole("heading", {
      level: 2,
      name: "Exchange rate for riel",
    });
    expect(side).toContainElement(rate);
    // The fields sit two per row (FieldGrid); the buttons are inside the form.
    expect(form.querySelector(".ui-fields")).toContainElement(
      screen.getByRole("button", { name: "Receive payment" }),
    );

    // No Customer yet: no Customer card, and nothing was read for it.
    expect(screen.queryByRole("heading", { name: "Customer" })).toBeNull();
    expect(get).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/^Customer/), {
      target: { value: LIM },
    });
    const title = await screen.findByRole("heading", {
      level: 2,
      name: "Customer",
    });
    expect(side).toContainElement(title);
    // The Customer card comes first in the side column, as in the design.
    expect(side?.firstElementChild).toContainElement(title);
    const cardBox = title.closest("section");
    if (cardBox === null) throw new Error("no Customer card");
    const inCard = within(cardBox);
    expect(await inCard.findByText("012 345 678")).toBeInTheDocument();
    expect(inCard.getByText("Lim Sophal")).toBeInTheDocument();
    expect(inCard.getByText("Lease active")).toBeInTheDocument();
    expect(inCard.getByText("Primary Tenant · U204")).toBeInTheDocument();
    expect(await inCard.findByText("9 of 11 Invoices")).toBeInTheDocument();
    expect(await inCard.findByText("$25.00")).toBeInTheDocument();
    expect(inCard.getByText("$385.00")).toBeInTheDocument();
    expect(inCard.getByRole("link", { name: "Open Customer" })).toHaveAttribute(
      "href",
      `#/customers/${LIM}`,
    );
    expect(get).toHaveBeenCalledWith(LIM);
  });

  it("TEST-FE-2128 without the Customer card's reads (an older caller) the form still shows the riel rate card and no Customer card", async () => {
    render(
      <ReceivePayment
        api={paymentsApi()}
        data={DATA}
        initialCustomer={LIM}
        language="en"
        onSaved={vi.fn()}
        propertyId="property-1"
      />,
    );
    await screen.findAllByText(/INV260006/);
    expect(
      screen.getByRole("heading", { name: "Exchange rate for riel" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Customer" })).toBeNull();
  });

  it("TEST-FE-2779 (UX-50) Receive payment in Khmer shows every number in Latin digits: the form with the payer's Customer card, a riel amount the app rate refuses, the confirm dialog and the saved page", async () => {
    const saved: ReceiveResult = {
      paymentId: "p-2",
      receiptNumber: "RCP260046",
      currency: "USD",
      receivedMinor: 38_500,
      usdCents: 38_500,
      allocations: [
        { kind: "INVOICE", invoiceNumber: "INV260006", amount: 35_000 },
        {
          kind: "LATE_PAYMENT_CHARGE",
          invoiceNumber: "INV260006",
          amount: 3_500,
        },
      ],
      left: 0,
      credit: 0,
    };
    render(
      <ReceivePayment
        api={paymentsApi({
          khrRate: vi.fn<PaymentsApi["khrRate"]>(() =>
            Promise.resolve({ rate: 4_083 }),
          ),
          receive: vi.fn<PaymentsApi["receive"]>(() => Promise.resolve(saved)),
        })}
        data={DATA}
        language="km"
        now={new Date("2026-11-12T03:00:00Z")}
        onSaved={vi.fn()}
        payerCard={reads().card}
        propertyId="property-1"
      />,
    );

    /** Every text node and every aria-label, title and placeholder on the page with a Khmer digit (០-៩). */
    const khmerDigits = (): string[] => {
      const digit = /[០-៩]/;
      const where = (element: Element | null) =>
        element === null
          ? "(no element)"
          : `${element.tagName.toLowerCase()}${[...element.classList].map((name) => `.${name}`).join("")}`;
      const found: string[] = [];
      const walker = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_TEXT,
      );
      for (
        let node = walker.nextNode();
        node !== null;
        node = walker.nextNode()
      ) {
        const text = node.nodeValue ?? "";
        if (digit.test(text))
          found.push(`${where(node.parentElement)} "${text.trim()}"`);
      }
      for (const element of document.body.querySelectorAll(
        "[aria-label], [title], [placeholder]",
      )) {
        for (const name of ["aria-label", "title", "placeholder"]) {
          const value = element.getAttribute(name);
          if (value !== null && digit.test(value))
            found.push(`${where(element)} [${name}] "${value}"`);
        }
      }
      return found;
    };
    const check = (state: string) => {
      const found = khmerDigits();
      expect
        .soft(
          found,
          `Receive payment (km), ${state}: UX-50 wants Latin digits (0-9); found Khmer digits in ${String(found.length)} text(s): ${found.join(" | ")}`,
        )
        .toEqual([]);
    };
    const field = (id: string): HTMLElement => {
      const element = document.getElementById(id);
      if (element === null) throw new Error(`no field ${id}`);
      return element;
    };
    const currency = (index: number): HTMLElement => {
      const button = document.querySelectorAll<HTMLElement>(
        '[aria-labelledby="rp-cur"] button',
      )[index];
      if (button === undefined)
        throw new Error(`no currency button ${String(index)}`);
      return button;
    };
    const submit = (): HTMLElement => {
      const button = document.querySelector<HTMLElement>(
        'form button[type="submit"]',
      );
      if (button === null) throw new Error("no submit button in the form");
      return button;
    };

    // 1. The form with the payer's Customer card, the pay-for list and the riel rate card.
    fireEvent.change(field("rp-cust"), { target: { value: LIM } });
    await screen.findAllByText("INV260006");
    await waitFor(() => {
      expect(document.getElementById("rp-cust-card")).not.toBeNull();
    });
    const cardBox = field("rp-cust-card").closest("section");
    if (cardBox === null) throw new Error("no Customer card");
    const inCard = within(cardBox);
    expect(
      await inCard.findByText(lt("km", "cu_ontime_v", "9", "11")),
    ).toBeInTheDocument();
    expect(await inCard.findByText("$385.00")).toBeInTheDocument();
    check("the form with the Customer card");

    // 2. Riel the app rate refuses: the error summary and the riel help line.
    fireEvent.click(currency(1));
    fireEvent.change(field("rp-amt"), { target: { value: "100000" } });
    fireEvent.click(submit());
    expect(
      (
        await screen.findAllByText(
          pyt(
            "km",
            "err_riel_grid",
            "100,000",
            "99,993",
            "$24.49",
            "100,034",
            "$24.50",
          ),
        )
      ).length,
    ).toBeGreaterThan(0);
    check("a riel amount the app rate refuses");

    // 3. US dollars that pay everything: the confirm dialog.
    fireEvent.click(currency(0));
    fireEvent.change(field("rp-amt"), { target: { value: "385.00" } });
    fireEvent.click(submit());
    const dialog = await screen.findByRole("dialog");
    check("the confirm dialog");

    // 4. The saved page.
    fireEvent.click(
      within(dialog).getByRole("button", { name: pyt("km", "rp_submit") }),
    );
    expect(
      await screen.findByText(pyt("km", "done_again")),
    ).toBeInTheDocument();
    check("the saved page");
  });
});

describe('UI v81 module batch 2: the "Exchange rate for riel" card', () => {
  it("TEST-FE-2129 with a rate the card shows the published rate with its time, the server's markup, the app rate, the typed amount in riel and what each unpaid item costs in riel, with the form's own rounding", () => {
    render(
      <RielRateCard
        items={ITEMS}
        language="en"
        rate={{
          rate: 4_113,
          reference: "4092.000000",
          at: "2026-11-12T01:00:00Z",
          markupBp: 50,
        }}
        toRiel={rielFor}
        typedCents={35_000}
        typedRiel={null}
        when="12/11/2026, 08:00"
      />,
    );
    const card = screen
      .getByRole("heading", { level: 2, name: "Exchange rate for riel" })
      .closest("section");
    if (card === null) throw new Error("no rate card");
    const lines = [...card.querySelectorAll(".ui-well .line")].map(
      (line) => line.textContent,
    );
    expect(lines).toEqual([
      "ABA sell rateAutomatic, 12/11/2026, 08:004,092 ៛",
      "Plus 0.5%4,112.46",
      "App rate (rounded up)4,113 ៛ = $1.00",
      "In riel at this rate1,439,550 ៛",
    ]);
    // What each unpaid item costs in riel: the same rounding as the form (rielFor).
    expect(
      [...card.querySelectorAll(".ui-fxpay li")].map((row) => row.textContent),
    ).toEqual([
      `To pay $350.00 in riel · INV260006${rielFor(35_000, 4_113).toLocaleString("en-US")} ៛$350.00 × 4,113 ៛ = 1,439,550 ៛`,
      `To pay $35.00 in riel · Late-payment charge on INV260006${rielFor(3_500, 4_113).toLocaleString("en-US")} ៛$35.00 × 4,113 ៛ = 143,955 ៛`,
    ]);
    // An amount that is not whole riel says that it was rounded up.
    expect(rielProduct(4_480, 4_113)).toEqual({
      text: "184,262.4",
      whole: false,
    });
    expect(rielFor(4_480, 4_113)).toBe(184_263);
    expect(rielProduct(35_300, 4_113)).toEqual({
      text: "1,451,889",
      whole: true,
    });
    expect(rielProduct(1, 4_113)).toEqual({ text: "41.13", whole: false });
    expect(rielProduct(5, 4_101)).toEqual({ text: "205.05", whole: false });
    expect(
      within(card).getByText(/The app works these out\. Nobody can change/),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2144 with no markup (DL-228, a rate saved after PR #35) there is no Plus line: the ABA sell rate, then the app rate", () => {
    render(
      <RielRateCard
        items={[]}
        language="en"
        rate={{ rate: 4_092, reference: "4091.200000", markupBp: 0 }}
        toRiel={rielFor}
        typedCents={null}
        typedRiel={null}
        when={null}
      />,
    );
    expect(
      [...document.querySelectorAll(".ui-well .line")].map(
        (line) => line.textContent,
      ),
    ).toEqual([
      "ABA sell rate4,091.2 ៛",
      "App rate (rounded up)4,092 ៛ = $1.00",
    ]);
    expect(screen.queryByText(/^Plus /)).toBeNull();
  });

  it("TEST-FE-2129 a payment typed in riel shows its worth in US dollars; a server that names no published rate or no markup shows the app rate alone; the markup is the server's own number", () => {
    const { rerender } = render(
      <RielRateCard
        items={[]}
        language="en"
        rate={{ rate: 4_113, reference: "4092.000000", markupBp: 50 }}
        toRiel={rielFor}
        typedCents={null}
        typedRiel={{ riel: 1_439_550, cents: 35_000 }}
        when={null}
      />,
    );
    const lines = () =>
      [...document.querySelectorAll(".ui-well .line")].map(
        (line) => line.textContent,
      );
    expect(lines()).toEqual([
      "ABA sell rate4,092 ៛",
      "Plus 0.5%4,112.46",
      "App rate (rounded up)4,113 ៛ = $1.00",
      "Worth in US dollars$350.00",
    ]);
    expect(document.querySelector(".ui-fxpay")).toBeNull();

    // Riel that is not an exact dollar value: a dash, never a guessed amount.
    rerender(
      <RielRateCard
        items={[]}
        language="en"
        rate={{ rate: 4_113 }}
        toRiel={rielFor}
        typedCents={null}
        typedRiel={{ riel: 1_000, cents: null }}
        when={null}
      />,
    );
    expect(lines()).toEqual([
      "App rate (rounded up)4,113 ៛ = $1.00",
      "Worth in US dollars—",
    ]);

    // The published rate without the markup: no "Plus" line is made up.
    rerender(
      <RielRateCard
        items={[]}
        language="en"
        rate={{ rate: 4_113, reference: "4092.000000" }}
        toRiel={rielFor}
        typedCents={null}
        typedRiel={null}
        when={null}
      />,
    );
    expect(lines()).toEqual([
      "ABA sell rate4,092 ៛",
      "App rate (rounded up)4,113 ៛ = $1.00",
    ]);

    // Another markup from the server is shown as the server gives it.
    expect(markedUp("4092.000000", 50)).toBe("4,112.46");
    expect(markedUp("4092.000000", 100)).toBe("4,132.92");
    expect(markedUp("4100", 0)).toBe("4,100");
    expect(markedUp("4092.5", 50)).toBe("4,112.963");
    expect(markedUp("not a rate", 50)).toBeNull();
    expect(markedUp("4092.000000", -1)).toBeNull();
    expect(markedUp("4092.000000", 0.5)).toBeNull();
    expect(percentOf(50)).toBe("0.5");
    expect(percentOf(100)).toBe("1");
    expect(percentOf(125)).toBe("1.25");
  });

  it("TEST-FE-2130 while the rate is read the card says so; when the server has no rate the card says Not available and to record in US dollars, and shows no riel amounts", () => {
    const { rerender } = render(
      <RielRateCard
        items={ITEMS}
        language="en"
        rate={undefined}
        toRiel={rielFor}
        typedCents={35_000}
        typedRiel={null}
        when={null}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(document.querySelector(".ui-well")).toBeNull();

    rerender(
      <RielRateCard
        items={ITEMS}
        language="en"
        rate={null}
        toRiel={rielFor}
        typedCents={35_000}
        typedRiel={null}
        when={null}
      />,
    );
    expect(document.querySelector(".ui-well .line")?.textContent).toBe(
      "App rate (rounded up)Not available",
    );
    expect(
      screen.getByText(/^Today's riel rate is not available yet/),
    ).toBeInTheDocument();
    expect(document.querySelector(".ui-fxpay")).toBeNull();
    expect(document.body.textContent).not.toContain("៛");
  });

  it("TEST-FE-2131 the client reads the app rate with the published rate, its time and the markup when the server names them, the app rate alone when it does not, and no rate when none is available", async () => {
    Object.defineProperty(document, "cookie", {
      configurable: true,
      value: "__Host-prm_csrf=payments-token",
    });
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    const answer = (data: unknown) =>
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ data }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    const client = createPaymentsApi();

    answer({
      status: "available",
      system_rate_khr_per_usd: 4_113,
      reference_rate_khr_per_usd: "4092.000000",
      applicable_at: "2026-11-12T01:00:00Z",
      markup_basis_points: 50,
    });
    await expect(client.khrRate("property-1")).resolves.toEqual({
      rate: 4_113,
      reference: "4092.000000",
      at: "2026-11-12T01:00:00Z",
      markupBp: 50,
    });
    // A preview of one dollar: nothing is saved, so no key is sent.
    const [path, init] = fetchMock.mock.calls[0] ?? [];
    expect(path).toBe("/api/v1/properties/property-1/payments/khr-preview");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify({ usd_amount_cents: 100 }));
    expect(
      (init?.headers as Record<string, string>)["Idempotency-Key"],
    ).toBeUndefined();

    answer({ status: "available", system_rate_khr_per_usd: 4_113 });
    await expect(client.khrRate("property-1")).resolves.toEqual({
      rate: 4_113,
    });

    // A markup that is not a whole number of hundredths of a percent is left out, not guessed.
    answer({
      status: "available",
      system_rate_khr_per_usd: 4_113,
      reference_rate_khr_per_usd: "4092.000000",
      markup_basis_points: "50",
    });
    await expect(client.khrRate("property-1")).resolves.toEqual({
      rate: 4_113,
      reference: "4092.000000",
    });

    answer({ status: "unavailable" });
    await expect(client.khrRate("property-1")).resolves.toBeNull();
  });
});

describe("UI v81 module batch 2: the payer's Customer card", () => {
  it("TEST-FE-2132 the card names the payer's Lease status and Unit from their newest signed Lease; a payer without a Lease shows the Unit alone and no status; a deactivated Customer says so instead", async () => {
    const { card } = reads();
    const { rerender } = render(
      <PayerCard
        customerId={DARA}
        data={DATA}
        headingId="payer"
        language="en"
        propertyId="property-1"
        reads={card}
        today="2026-11-12"
      />,
    );
    expect(await screen.findByText("012 345 678")).toBeInTheDocument();
    expect(screen.getByText("Dara Kim")).toBeInTheDocument();
    expect(screen.getByText("Primary Tenant · U101")).toBeInTheDocument();
    // The Lease ends on 20/11/2026: the chip is the Lease list's own.
    expect(screen.getByText("Ending soon")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Customer" })).toHaveAttribute(
      "id",
      "payer",
    );

    // A short-stay guest: a Unit, no Lease.
    rerender(
      <PayerCard
        customerId={GUEST}
        data={DATA}
        headingId="payer"
        language="en"
        propertyId="property-1"
        reads={card}
        today="2026-11-12"
      />,
    );
    expect(await screen.findByText("Hun Sovann")).toBeInTheDocument();
    expect(screen.getByText("U402")).toBeInTheDocument();
    expect(screen.queryByText(/Primary Tenant/)).toBeNull();
    expect(screen.queryByText(/Lease active|Ending soon/)).toBeNull();

    // A deactivated Customer: the card says so in place of the Lease status.
    const off = reads();
    off.get.mockResolvedValue({
      customer_id: LIM,
      legal_name: "Lim Sophal",
      phone_number: null,
      active: false,
    } as CustomerDetail);
    rerender(
      <PayerCard
        customerId={LIM}
        data={DATA}
        headingId="payer"
        language="en"
        propertyId="property-1"
        reads={off.card}
        today="2026-11-12"
      />,
    );
    expect(await screen.findByText("Deactivated")).toBeInTheDocument();
    expect(screen.queryByText("Lease active")).toBeNull();

    // Before the names are read the card still stands, with a dash for the name.
    rerender(
      <PayerCard
        customerId="customer-unknown"
        data={null}
        headingId="payer"
        language="en"
        propertyId="property-1"
        reads={reads({ mayCustomers: false }).card}
        today="2026-11-12"
      />,
    );
    expect(screen.getByText("—", { selector: ".ui-who-name" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open Customer" })).toBeNull();
  });

  it("TEST-FE-2995 (UX-42, UX-45) when a read of the Customer card really fails the card shows one Retry, under Unpaid Invoices, as soon as it fails; Retry reads the whole card again, shows no old amount meanwhile and puts the focus on the title of the card; a read that the person has no right to, a Customer that is not found and a read that the page does not ask for bring no Retry", async () => {
    const READING = "Reading…";
    const NOT_READ = "Could not be read now.";
    type Part = "Customer" | "paid-on-time" | "ledger";
    const PARTS: readonly Part[] = ["Customer", "paid-on-time", "ledger"];
    interface Amounts {
      phone: string;
      onTime: number;
      credit: number;
      owed: number;
    }
    const BEFORE: Amounts = {
      phone: "012 000 128",
      onTime: 9,
      credit: 2_500,
      owed: 38_500,
    };
    const AFTER: Amounts = {
      phone: "012 000 129",
      onTime: 8,
      credit: 1_100,
      owed: 52_000,
    };
    type Errors = Partial<Record<Part, Error>>;

    const settle = () =>
      act(async () => {
        await new Promise((done) => {
          setTimeout(done, 0);
        });
      });

    /** The card of this payer, on a server whose reads can fail or wait. */
    const open = async (
      errors: Errors,
      held: readonly Part[] = [],
      overrides: Partial<PayerCardReads> = {},
    ) => {
      cleanup();
      const server = { has: BEFORE, errors, held };
      let waiting: { part: Part; end: () => void }[] = [];
      /** A read gets what the server has when it is asked for. */
      const answer = <T,>(part: Part, value: (has: Amounts) => T) =>
        new Promise<T>((resolve, reject) => {
          const error = server.errors[part];
          const found = value(server.has);
          const end = () => {
            if (error === undefined) resolve(found);
            else reject(error);
          };
          if (server.held.includes(part)) waiting.push({ part, end });
          else end();
        });
      const { card, get, read, customerPaidOnTime } = reads(overrides);
      get.mockImplementation((id) =>
        answer(
          "Customer",
          ({ phone }) =>
            ({
              customer_id: id,
              legal_name: DATA.names.get(id) ?? "",
              phone_number: phone,
              active: true,
            }) as CustomerDetail,
        ),
      );
      read.mockImplementation(() =>
        answer(
          "ledger",
          ({ credit, owed }) =>
            ({
              section: "history",
              items: [],
              position: {
                credit_usd_cents: String(credit),
                total_owed_usd_cents: String(owed),
              },
            }) as unknown as LedgerReply,
        ),
      );
      customerPaidOnTime.mockImplementation(() =>
        answer("paid-on-time", ({ onTime }) => ({
          on_time: onTime,
          invoice_count: 11,
        })),
      );
      const payer = (customerId: string) => (
        <PayerCard
          customerId={customerId}
          data={DATA}
          headingId="payer"
          language="en"
          propertyId="property-1"
          reads={card}
          today="2026-11-12"
        />
      );
      const view = render(payer(LIM));
      await settle();
      return {
        server,
        /** The reads that wait now; they are taken out, so that they can end later. */
        take: () => {
          const taken = waiting;
          waiting = [];
          return taken;
        },
        counts: () =>
          `${String(get.mock.calls.length)}, ${String(customerPaidOnTime.mock.calls.length)} and ${String(read.mock.calls.length)} read(s)`,
        show: async (customerId: string) => {
          view.rerender(payer(customerId));
          await settle();
        },
      };
    };
    type Page = Awaited<ReturnType<typeof open>>;
    const end = async (taken: ReturnType<Page["take"]>) => {
      for (const one of taken) one.end();
      await settle();
    };

    const cardBox = () => {
      const box = document.getElementById("payer")?.closest("section");
      if (!box) throw new Error("no Customer card");
      return box;
    };
    const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
    /** The four lines of the card; `instead`: the words in place of what a read brings. */
    const linesWith = (
      { phone, onTime, credit, owed }: Amounts,
      instead: Partial<Record<Part, string>> = {},
    ) =>
      `Phone "${instead.Customer ?? phone}", Paid on time "${instead["paid-on-time"] ?? `${String(onTime)} of 11 Invoices`}", Customer Credit "${instead.ledger ?? dollars(credit)}", Unpaid Invoices "${instead.ledger ?? dollars(owed)}"`;
    const linesNow = () => {
      const [phone, onTime, credit] = [
        ...cardBox().querySelectorAll("dd:not(.note)"),
      ].map((entry) => entry.textContent.trim());
      const owed = cardBox()
        .querySelector(".ui-well .line > b:last-child")
        ?.textContent.trim();
      return `Phone "${phone ?? "not there"}", Paid on time "${onTime ?? "not there"}", Customer Credit "${credit ?? "not there"}", Unpaid Invoices "${owed ?? "not there"}"`;
    };

    const retries = () =>
      [...cardBox().querySelectorAll("button")].filter(
        (button) => button.textContent.trim() === "Retry",
      );
    const retryNow = () => {
      const [button, ...more] = retries();
      if (button === undefined) return "no Retry";
      if (more.length > 0) return `${String(more.length + 1)} Retry buttons`;
      const named = within(cardBox())
        .queryAllByRole("button", { name: "Retry: Customer" })
        .includes(button);
      const well = cardBox().querySelector(".ui-well");
      const under =
        well !== null &&
        (well.compareDocumentPosition(button) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
          0;
      return !named
        ? 'Retry on the card, not named "Retry: Customer"'
        : !under
          ? "Retry on the card, not under Unpaid Invoices"
          : "Retry on the card";
    };
    const focusNow = () => {
      const place = document.activeElement;
      if (place === null || place === document.body) return "nowhere";
      return place === document.getElementById("payer")
        ? "on the title of the card"
        : `on "${place.textContent.trim()}"`;
    };
    const same = (where: string, wanted: string, found: string) => {
      expect
        .soft(found, `${where}: expected ${wanted}; found ${found}`)
        .toBe(wanted);
    };
    const sees = (where: string, retry: boolean, lines: string) => {
      same(where, retry ? "Retry on the card" : "no Retry", retryNow());
      same(`${where}, the lines`, lines, linesNow());
    };
    /** Presses Retry as a browser does, with the focus on it; false when it is not there. */
    const pressRetry = async () => {
      const [button] = retries();
      if (button === undefined) return false;
      button.focus();
      fireEvent.click(button);
      await settle();
      return true;
    };

    // 1. What stays as it is: every read works, or a new read could never help.
    await open({});
    sees("every read works", false, linesWith(BEFORE));
    const never: [what: string, errors: Errors][] = [
      [
        "the Customer read is refused (401, 403 or 404)",
        { Customer: new CustomerUnavailableError() },
      ],
      ...[401, 403, 404, 422].map((status): [string, Errors] => [
        `the ledger read is refused (${String(status)})`,
        { ledger: new CustomerLedgerError("HTTP_REJECTION", status) },
      ]),
      [
        "the paid-on-time read is refused (401 or 403)",
        { "paid-on-time": new ReportsNotAllowedError() },
      ],
      [
        "the paid-on-time read is refused (404)",
        { "paid-on-time": new ExportGoneError() },
      ],
      [
        "the paid-on-time read is refused (422)",
        { "paid-on-time": new ExportRefusedError() },
      ],
    ];
    const notRead = (errors: Errors) =>
      Object.fromEntries(
        PARTS.filter((part) => errors[part] !== undefined).map((part) => [
          part,
          NOT_READ,
        ]),
      );
    for (const [what, errors] of never) {
      await open(errors);
      sees(what, false, linesWith(BEFORE, notRead(errors)));
    }
    const notAsked: [
      what: string,
      overrides: Partial<PayerCardReads>,
      instead: Partial<Record<Part, string>>,
      counts: string,
    ][] = [
      [
        "no right to Customers",
        { mayCustomers: false },
        { Customer: NOT_READ },
        "0, 1 and 1 read(s)",
      ],
      [
        "no right to Invoices",
        { mayInvoices: false },
        { "paid-on-time": NOT_READ },
        "1, 0 and 1 read(s)",
      ],
      [
        "a page that does not ask for the ledger",
        { ledgerApi: undefined },
        { ledger: NOT_READ },
        "1, 1 and 0 read(s)",
      ],
      [
        "a page that does not ask for paid-on-time",
        { reports: undefined },
        { "paid-on-time": NOT_READ },
        "1, 0 and 1 read(s)",
      ],
    ];
    for (const [what, overrides, instead, counts] of notAsked) {
      const page = await open({}, [], overrides);
      sees(what, false, linesWith(BEFORE, instead));
      same(what, counts, page.counts());
    }

    // 2. One read fails: a connection, a 5xx, or an answer that cannot be read.
    const fails: [part: Part, how: string, error: Error][] = [
      ["Customer", "", new CustomerRequestError()],
      ["paid-on-time", "", new ReportsUnavailableError()],
      ["ledger", "", new CustomerLedgerError("UNAVAILABLE")],
      ["ledger", " (500)", new CustomerLedgerError("HTTP_REJECTION", 500)],
      ["ledger", " (503)", new CustomerLedgerError("HTTP_REJECTION", 503)],
      [
        "ledger",
        " (an answer that cannot be read)",
        new CustomerLedgerError("INVALID_RESPONSE", 200),
      ],
    ];
    const ALL_READING = linesWith(BEFORE, {
      Customer: READING,
      "paid-on-time": READING,
      ledger: READING,
    });
    for (const [part, how, error] of fails) {
      const errors: Errors = { [part]: error };
      let where = `only the ${part} read fails${how}`;
      const page = await open(errors);
      sees(where, true, linesWith(BEFORE, notRead(errors)));
      same(`${where}, the focus`, "nowhere", focusNow());

      // Retry runs and fails again, then it works, with new amounts.
      page.server.held = PARTS;
      if (!(await pressRetry())) continue;
      where = `${where}, Retry`;
      sees(`${where} runs`, false, ALL_READING);
      same(`${where} runs`, "2, 2 and 2 read(s)", page.counts());
      same(`${where} runs, the focus`, "on the title of the card", focusNow());
      await end(page.take());
      sees(`${where} fails too`, true, linesWith(BEFORE, notRead(errors)));
      page.server.errors = {};
      page.server.has = AFTER;
      await pressRetry();
      sees(`${where} runs again`, false, ALL_READING);
      await end(page.take());
      where = `${where} works at last`;
      sees(where, false, linesWith(AFTER));
      same(where, "3, 3 and 3 read(s)", page.counts());
      same(`${where}, the focus`, "on the title of the card", focusNow());
    }

    // 3. Retry shows as soon as one read failed. An old answer that comes after it changes nothing.
    for (const [part, , error] of fails.slice(0, 3)) {
      const others = PARTS.filter((one) => one !== part);
      let where = `the ${part} read fails while the others run`;
      const page = await open({ [part]: error }, others);
      sees(
        where,
        true,
        linesWith(BEFORE, {
          ...Object.fromEntries(others.map((one) => [one, READING])),
          [part]: NOT_READ,
        }),
      );
      const old = page.take();
      page.server.errors = {};
      page.server.has = AFTER;
      page.server.held = PARTS;
      if (!(await pressRetry())) continue;
      await end(old);
      where = `${where}, Retry runs and the old answers come`;
      sees(where, false, ALL_READING);
      await end(page.take());
      sees(`${where}, then the new ones`, false, linesWith(AFTER));
    }

    // 4. Every read fails: still one Retry.
    const everyError: Errors = {
      Customer: new CustomerRequestError(),
      "paid-on-time": new ReportsUnavailableError(),
      ledger: new CustomerLedgerError("UNAVAILABLE"),
    };
    let page = await open(everyError);
    sees("every read fails", true, linesWith(BEFORE, notRead(everyError)));

    // 5. One line lacks the right and another read really failed: Retry is for the one that failed.
    page = await open({ ledger: new CustomerLedgerError("UNAVAILABLE") }, [], {
      mayCustomers: false,
    });
    let where = "no right to Customers, and the ledger read fails";
    sees(
      where,
      true,
      linesWith(BEFORE, { Customer: NOT_READ, ledger: NOT_READ }),
    );
    page.server.errors = {};
    if (await pressRetry()) {
      where = `${where}, then Retry works`;
      sees(where, false, linesWith(BEFORE, { Customer: NOT_READ }));
      same(where, "0, 2 and 2 read(s)", page.counts());
    }
    const refusedAndFailed: Errors = {
      ledger: new CustomerLedgerError("HTTP_REJECTION", 403),
      "paid-on-time": new ReportsUnavailableError(),
    };
    page = await open(refusedAndFailed);
    where = "the ledger read is refused (403), and the paid-on-time read fails";
    sees(where, true, linesWith(BEFORE, notRead(refusedAndFailed)));
    page.server.errors = { ledger: refusedAndFailed.ledger };
    if (await pressRetry())
      sees(
        `${where}, then Retry works`,
        false,
        linesWith(BEFORE, { ledger: NOT_READ }),
      );

    // 6. Another Customer on the same page: the Retry of the one before goes.
    page = await open({ ledger: new CustomerLedgerError("UNAVAILABLE") });
    page.server.errors = {};
    page.server.held = PARTS;
    await page.show(DARA);
    where = "a read failed, then another Customer";
    sees(where, false, ALL_READING);
    await end(page.take());
    sees(`${where}, every read works`, false, linesWith(BEFORE));
  });
});

describe("UI v81 module batch 2: the Receipt page on the shared page layout", () => {
  it('TEST-FE-2133 the Receipt page has Back to Payments on top, the Receipt number as the page\'s heading with its status and a one-line summary, the print buttons on the right, the sheet on the left and "Paid for", the Customer card and "Reprints" beside it; an Invoice line names its Due date', async () => {
    const { card } = reads();
    render(
      <ReceiptPage
        api={{
          receipt: vi.fn<PaymentsApi["receipt"]>(() =>
            Promise.resolve(RECEIPT),
          ),
          reprint: vi.fn<PaymentsApi["reprint"]>(() => Promise.resolve()),
        }}
        data={DATA}
        language="en"
        mayReprint
        namesFailed={false}
        onRetryNames={() => undefined}
        payerCard={card}
        paymentId="p-1"
        propertyId="property-1"
      />,
    );
    // While the Receipt is read the page already has its head with the Back link.
    expect(
      screen.getByRole("heading", { level: 1, name: "Receipt" }),
    ).toBeInTheDocument();
    const title = await screen.findByRole("heading", {
      level: 1,
      name: "Receipt RCP260045",
    });
    const head = title.closest("header");
    if (head === null) throw new Error("no page head");
    expect(head.firstElementChild).toBe(
      screen.getByRole("button", { name: "Back to Payments" }),
    );
    expect(title).toHaveClass("ui-num");
    expect(within(head).getByText("Matched")).toBeInTheDocument();
    expect(within(head).getByText("Lim Sophal · U204 · $735.67")).toHaveClass(
      "ui-pagehead-sub",
    );
    const actions = head.querySelector(".ui-pagehead-actions");
    expect(actions).toContainElement(
      screen.getByRole("button", { name: "Print Receipt" }),
    );
    expect(actions).toContainElement(
      screen.getByRole("button", { name: "Reprint" }),
    );

    // The sheet on the left; the side cards in the design's order, each with a level 2 title.
    const layout = document.querySelector(".ui-detail");
    const sheet = document.querySelector<HTMLElement>(".ui-sheetwrap");
    const side = layout?.querySelector<HTMLElement>(".ui-detail-side");
    if (sheet === null || side === null || side === undefined)
      throw new Error("no sheet or no side column");
    expect(layout?.firstElementChild).toContainElement(sheet);
    expect([...side.querySelectorAll("h2")].map((h) => h.textContent)).toEqual([
      "Paid for",
      "Customer",
      "Reprints",
    ]);
    expect(await within(side).findByText("012 345 678")).toBeInTheDocument();
    expect(within(side).getByText("Primary Tenant · U204")).toBeInTheDocument();

    // An Invoice line says what its date is; the Invoice number opens the Invoice.
    const paidFor = screen
      .getByRole("heading", { level: 2, name: "Paid for" })
      .closest("section");
    if (paidFor === null) throw new Error("no Paid for card");
    expect(paidFor.textContent).toContain("Due date 17/11/2026");
    expect(
      within(paidFor).getByRole("link", { name: "INV260020" }),
    ).toHaveAttribute("href", "#/invoices/inv%3Ainv-20");
    expect(within(side).getByText("Not reprinted.")).toHaveClass("ui-tight");
  });

  it("TEST-FE-2133 without the Customer card's reads the Receipt page shows Paid for and Reprints only; a Receipt that cannot be found keeps the Back link", async () => {
    const { rerender } = render(
      <ReceiptPage
        api={{
          receipt: vi.fn<PaymentsApi["receipt"]>(() =>
            Promise.resolve(RECEIPT),
          ),
          reprint: vi.fn<PaymentsApi["reprint"]>(() => Promise.resolve()),
        }}
        data={DATA}
        language="en"
        mayReprint={false}
        namesFailed={false}
        onRetryNames={() => undefined}
        paymentId="p-1"
        propertyId="property-1"
      />,
    );
    await screen.findByRole("heading", { name: "Receipt RCP260045" });
    expect(
      [...document.querySelectorAll(".ui-detail-side h2")].map(
        (h) => h.textContent,
      ),
    ).toEqual(["Paid for", "Reprints"]);
    expect(screen.queryByRole("button", { name: "Reprint" })).toBeNull();

    rerender(
      <ReceiptPage
        api={{
          receipt: vi.fn<PaymentsApi["receipt"]>(() =>
            Promise.reject(new Error("offline")),
          ),
          reprint: vi.fn<PaymentsApi["reprint"]>(() => Promise.resolve()),
        }}
        data={DATA}
        key="again"
        language="en"
        mayReprint={false}
        namesFailed={false}
        onRetryNames={() => undefined}
        paymentId="p-2"
        propertyId="property-1"
      />,
    );
    expect(
      await screen.findByRole("button", { name: "Retry" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Back to Payments" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Receipt" }),
    ).toBeInTheDocument();
  });
});

describe("UI v81 module batch 2: what a person presses is 44 px tall on every screen", () => {
  const css = readFileSync("src/shell/screens.css", "utf8");
  /** The declarations of every rule written as "<selector> {". */
  const rules = (selector: string): string[] => {
    const found: string[] = [];
    for (
      let at = css.indexOf(`${selector} {`);
      at >= 0;
      at = css.indexOf(`${selector} {`, at + 1)
    ) {
      // Only a selector at the start of a line (or after a list's comma) counts.
      const before = css.slice(Math.max(0, at - 1), at);
      if (before !== "" && !/\s/.test(before)) continue;
      const open = css.indexOf("{", at);
      found.push(css.slice(open + 1, css.indexOf("}", open)));
    }
    return found;
  };

  it("TEST-FE-2134 a switch button is 44 px tall on a computer and on a phone, and the tighter look of a short desktop screen makes no button, switch, tab or number card shorter than 44 px", () => {
    const seg = rules(".ui-seg button");
    expect(seg.length).toBeGreaterThanOrEqual(2);
    for (const block of seg) {
      const height = /min-height:\s*(\d+)px/.exec(block);
      if (height !== null) expect(Number(height[1])).toBeGreaterThanOrEqual(44);
    }
    expect(seg.some((block) => block.includes("min-height: 44px"))).toBe(true);

    // Every rule of the short look: no pressable thing is given a height under 44 px.
    const short = [
      ...css.matchAll(/body\.ui-fit\.ui-short ([^{]+)\{([^}]*)\}/g),
    ];
    expect(short.length).toBeGreaterThan(10);
    for (const [, selector = "", block = ""] of short) {
      const height = /min-height:\s*(\d+)px/.exec(block);
      if (height === null) continue;
      expect(
        Number(height[1]),
        `min-height of "${selector.trim()}"`,
      ).toBeGreaterThanOrEqual(44);
    }
    expect(
      rules("body.ui-fit.ui-short .ui-kpis:not(.ui-tasks) .ui-kpi").some(
        (block) => block.includes("min-height: 44px"),
      ),
    ).toBe(true);

    // A document number in a list (the Receipt's "Paid for") is pressed on a 44 px area.
    const inText = css.slice(
      css.indexOf(".shell-view a.ui-no,"),
      css.indexOf("}", css.indexOf(".shell-view a.ui-no,")),
    );
    expect(inText).toContain(".shell-view .ui-apps a.ui-num");
    expect(inText).toContain("padding: 13px 6px;");
    // A paragraph inside a card adds no margin of its own to the card's spacing.
    expect(rules(".ui-card > p.ui-tight")).toEqual(["\n  margin: 0;\n"]);
  });

  it("TEST-FE-2134 a form page can name its form for a screen reader", () => {
    render(
      <FormLayout
        label="Receive payment"
        main={<p>fields</p>}
        onSubmit={(event) => {
          event.preventDefault();
        }}
        side={<p>side</p>}
      />,
    );
    expect(screen.getByRole("form", { name: "Receive payment" })).toHaveClass(
      "ui-formlayout",
    );
    cleanup();
    render(
      <FormLayout
        main={<p>fields</p>}
        onSubmit={(event) => {
          event.preventDefault();
        }}
        side={<p>side</p>}
      />,
    );
    expect(document.querySelector("form")).not.toHaveAttribute("aria-label");
  });
});
