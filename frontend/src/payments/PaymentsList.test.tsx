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

import type { CustomerApi, CustomerDetail } from "../customerClient";
import type { CustomerLedgerApi, LedgerReply } from "../customerLedgerClient";
import { InvoiceClientError } from "../invoiceClient";
import type { InvoicesData } from "../invoices/invoicesData";
import {
  createPaymentsApi,
  type PaymentRow,
  type PaymentsApi,
  type PaymentsSummary,
  type ReceiptView,
} from "./paymentsClient";
import { isoDay, PaymentsList, periodRange } from "./PaymentsList";
import { ReceiptPage } from "./ReceiptPage";
import { pyt } from "./text";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const DATA: InvoicesData = {
  invoices: [],
  names: new Map([
    ["c-lim", "Lim Sophal"],
    ["c-dara", "Dara Kim"],
  ]),
  phones: new Map(),
  leaseUnits: new Map(),
  customerUnits: new Map([
    ["c-lim", "U204"],
    ["c-dara", "U101"],
  ]),
  customerLeases: new Map(),
  capabilities: [],
};

function row(overrides: Partial<PaymentRow>): PaymentRow {
  return {
    paymentId: "p-1",
    receiptNumber: "RCP260045",
    paymentDate: "2026-10-25",
    receivedAt: "2026-10-25T07:42:00+00:00",
    customerId: "c-lim",
    methodName: "ABA PAY",
    methodCode: "ABA",
    status: "RECEIVED",
    currency: "USD",
    receivedMinor: 48_000,
    usdCents: 48_000,
    left: 0,
    refunded: 0,
    kinds: { RENT: 40_000, LATE: 4_000, SVC: 4_000 },
    ...overrides,
  };
}

const ZERO = { cents: 0, payments: 0 };

const SUMMARY: PaymentsSummary = {
  from: "2026-10-01",
  to: "2026-10-25",
  truncated: false,
  payments: 3,
  received: 100_000,
  left: 10_000,
  leftPayments: 1,
  refunded: 0,
  rielMinor: 82_260,
  rielUsd: 2_000,
  kinds: {
    RENT: { cents: 80_000, payments: 2 },
    UTIL: { cents: 2_000, payments: 1 },
    SVC: { cents: 4_000, payments: 1 },
    LATE: { cents: 4_000, payments: 1 },
    DEPOSIT: ZERO,
    SHORT_STAY: ZERO,
    PRODUCTS: ZERO,
    DAMAGE: ZERO,
    OTHER: ZERO,
    CREDIT: ZERO,
  },
  rows: [
    row({}),
    row({
      paymentId: "p-2",
      receiptNumber: "RCP260044",
      customerId: "c-dara",
      currency: "KHR",
      receivedMinor: 82_260,
      usdCents: 2_000,
      methodName: "Cash",
      kinds: { UTIL: 2_000 },
    }),
    row({
      paymentId: "p-3",
      receiptNumber: "RCP260043",
      usdCents: 50_000,
      left: 10_000,
      kinds: { RENT: 40_000 },
    }),
    row({
      paymentId: "p-4",
      receiptNumber: "RCP260042",
      status: "REVERSED",
      kinds: {},
    }),
  ],
};

function api(summary: PaymentsSummary = SUMMARY) {
  return {
    summary: vi.fn<PaymentsApi["summary"]>(() => Promise.resolve(summary)),
  } satisfies Pick<PaymentsApi, "summary">;
}

function showList(paymentsApi = api()) {
  render(
    <PaymentsList
      api={paymentsApi}
      data={DATA}
      language="en"
      mayReceive
      propertyId="property-1"
      today="2026-10-25"
    />,
  );
  return paymentsApi;
}

function receiptRows(): string[] {
  return screen
    .getAllByRole("row")
    .slice(1)
    .map(
      (tableRow) => within(tableRow).getAllByRole("link")[0]?.textContent ?? "",
    );
}

describe("V1-058 R5c-3 Payments list", () => {
  it("TEST-FE-914 shows Total received and the category cards, the add-up line, and filters the list by a card or by money not matched yet", async () => {
    showList();
    await screen.findByText("RCP260045");

    expect(
      screen.getByRole("button", { name: /^Total received: \$1,000\.00/ }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", {
        name: /^Rent: \$800\.00\.$/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "The category cards ($900.00) and $100.00 not matched yet add up to $1,000.00. Riel payments (82,260 ៛) count at the dollar value recorded when they were received ($20.00).",
      ),
    ).toBeInTheDocument();
    expect(receiptRows()).toEqual([
      "RCP260045",
      "RCP260044",
      "RCP260043",
      "RCP260042",
    ]);
    expect(screen.getByText("82,260 ៛")).toBeInTheDocument();
    expect(screen.getAllByText("Lim Sophal", { selector: "td" })).toHaveLength(
      3,
    );
    // Each chip shows twice in the page: in its column, and folded under the number for phones.
    expect(screen.getAllByText("Reversed")).toHaveLength(2);
    expect(screen.getAllByText("Part matched")).toHaveLength(2);
    expect(screen.getByText("1 reversed, not counted")).toBeInTheDocument();
    expect(screen.getByText("$100.00 left")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Utilities:/ }));
    expect(receiptRows()).toEqual(["RCP260044"]);
    expect(
      screen.getByText(/Showing payments with Utilities\./),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(receiptRows()).toHaveLength(4);

    fireEvent.click(screen.getByRole("button", { name: /^Not matched/ }));
    expect(receiptRows()).toEqual(["RCP260043"]);
    expect(screen.getByRole("link", { name: "RCP260043" })).toHaveAttribute(
      "href",
      "#/payments/receipt%3Ap-3",
    );
  });

  it("TEST-FE-915 reads each period from the server, and Pick dates needs two real days in order", async () => {
    expect(periodRange("today", "2026-10-25")).toEqual([
      "2026-10-25",
      "2026-10-25",
    ]);
    expect(periodRange("month", "2026-10-25")).toEqual([
      "2026-10-01",
      "2026-10-25",
    ]);
    expect(periodRange("last", "2026-03-15")).toEqual([
      "2026-02-01",
      "2026-02-28",
    ]);
    expect(periodRange("last", "2026-01-10")).toEqual([
      "2025-12-01",
      "2025-12-31",
    ]);
    expect(periodRange("all", "2026-10-25")).toEqual([
      "2024-10-25",
      "2026-10-25",
    ]);
    expect(isoDay("29/02/2028")).toBe("2028-02-29");
    expect(isoDay("31/02/2026")).toBeNull();
    expect(isoDay("2026-10-01")).toBeNull();

    const paymentsApi = showList(
      api({
        ...SUMMARY,
        rows: [],
        payments: 0,
        received: 0,
        left: 0,
        rielMinor: 0,
        kinds: {
          RENT: ZERO,
          UTIL: ZERO,
          SVC: ZERO,
          LATE: ZERO,
          DEPOSIT: ZERO,
          SHORT_STAY: ZERO,
          PRODUCTS: ZERO,
          DAMAGE: ZERO,
          OTHER: ZERO,
          CREDIT: ZERO,
        },
      }),
    );
    await screen.findByText("No payments in this period.");
    expect(paymentsApi.summary).toHaveBeenLastCalledWith(
      "property-1",
      "2026-10-01",
      "2026-10-25",
    );
    expect(
      screen.getByText("The category cards add up to $0.00."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Last month" }));
    await waitFor(() => {
      expect(paymentsApi.summary).toHaveBeenLastCalledWith(
        "property-1",
        "2026-09-01",
        "2026-09-30",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Custom range" }));
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "20/10/2026" },
    });
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "10/10/2026" },
    });
    const calls = paymentsApi.summary.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Write both dates as dd/mm/yyyy, with From on or before To.",
    );
    expect(screen.getByLabelText("From")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "24/10/2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    await waitFor(() => {
      expect(paymentsApi.summary).toHaveBeenLastCalledWith(
        "property-1",
        "2026-10-20",
        "2026-10-24",
      );
    });
    expect(paymentsApi.summary.mock.calls.length).toBeGreaterThan(calls);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("TEST-FE-916 adds refunded money to the add-up line, and a failed read offers Retry", async () => {
    showList(api({ ...SUMMARY, refunded: 5_000, received: 105_000 }));
    expect(
      await screen.findByText(
        /The category cards \(\$900\.00\), \$50\.00 refunded and \$100\.00 not matched yet add up to \$1,050\.00\./,
      ),
    ).toBeInTheDocument();
    cleanup();

    const failing = {
      summary: vi
        .fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(SUMMARY),
    };
    render(
      <PaymentsList
        api={failing}
        data={null}
        language="en"
        mayReceive={false}
        propertyId="property-1"
        today="2026-10-25"
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText("RCP260045");
    expect(screen.queryByRole("link", { name: "Receive payment" })).toBeNull();
  });
});

const RECEIPT: ReceiptView = {
  paymentId: "p-1",
  receiptId: "r-1",
  receiptNumber: "RCP260045",
  status: "RECEIVED",
  customerId: "c-lim",
  receivedAt: "2026-10-25T07:42:00+00:00",
  currency: "KHR",
  receivedMinor: 2_014_330,
  usdCents: 49_000,
  rate: "4111",
  methodName: "ABA PAY",
  methodCode: "ABA",
  reference: "100245789",
  payerNote: null,
  receivedBy: "Chan Sophea",
  left: 1_000,
  lines: [
    {
      kind: "INVOICE",
      invoiceId: "inv-7",
      invoiceNumber: "INV260007",
      category: "RENT",
      dueDate: "2026-10-05",
      depositType: null,
      amount: 40_000,
    },
    {
      kind: "LATE_PAYMENT_CHARGE",
      invoiceId: "inv-7",
      invoiceNumber: "INV260007",
      category: null,
      dueDate: "2026-10-05",
      depositType: null,
      amount: 4_000,
    },
    {
      kind: "INVOICE",
      invoiceId: "inv-9",
      invoiceNumber: "INV260009",
      category: "RENT",
      dueDate: "2026-11-05",
      depositType: null,
      amount: 4_000,
    },
  ],
  reprints: [],
  reprintCount: 0,
};

function receiptApi(view: ReceiptView = RECEIPT) {
  return {
    receipt: vi.fn<PaymentsApi["receipt"]>(() => Promise.resolve(view)),
    reprint: vi.fn<PaymentsApi["reprint"]>(() => Promise.resolve()),
  } satisfies Pick<PaymentsApi, "receipt" | "reprint">;
}

function showReceipt(
  paymentsApi: Pick<PaymentsApi, "receipt" | "reprint">,
  mayReprint = true,
  data: InvoicesData | null = DATA,
  namesFailed = false,
  onRetryNames: () => void = () => undefined,
) {
  render(
    <ReceiptPage
      api={paymentsApi}
      data={data}
      language="en"
      mayReprint={mayReprint}
      namesFailed={namesFailed}
      onRetryNames={onRetryNames}
      paymentId="p-1"
      propertyId="property-1"
    />,
  );
}

describe("V1-058 R5c-3 Receipt page", () => {
  it("TEST-FE-917 prints what the payment paid line by line, an Invoice before its late-payment charge, and the money not used yet", async () => {
    const paymentsApi = receiptApi();
    showReceipt(paymentsApi);
    await screen.findByRole("heading", { name: "Receipt RCP260045" });
    expect(paymentsApi.receipt).toHaveBeenCalledWith("property-1", "p-1");

    const sheet = screen.getByRole("article");
    expect(within(sheet).getByText("Lim Sophal")).toBeInTheDocument();
    expect(within(sheet).getByText("Unit U204")).toBeInTheDocument();
    // No Payer note on the paper: the Paid for lines say what the money paid (owner, 28/10/2026).
    expect(within(sheet).queryByText("Payer note")).toBeNull();
    expect(within(sheet).queryByText("INV260007, INV260009")).toBeNull();
    expect(within(sheet).getByText("$490.00")).toBeInTheDocument();
    expect(within(sheet).getByText("2,014,330 ៛")).toBeInTheDocument();
    expect(
      within(sheet).getByText(/Rate 4,111 ៛ = \$1\.00/),
    ).toBeInTheDocument();
    expect(
      within(sheet).getByText("ABA transaction 100245789"),
    ).toBeInTheDocument();
    const paid = within(sheet)
      .getAllByRole("row")
      .slice(1)
      .map((tableRow) => tableRow.textContent);
    expect(paid).toEqual([
      "ថ្លៃឈ្នួលRentINV260007$400.00",
      "ថ្លៃពិន័យបង់យឺតLate-payment chargeon INV260007$40.00",
      "ថ្លៃឈ្នួលRentINV260009$40.00",
      "ប្រាក់មិនទាន់ប្រើNot used yetCredit or refund, as the Customer chooses$10.00",
    ]);
    expect(within(sheet).queryByText(/REPRINT/)).toBeNull();

    expect(
      screen.getAllByRole("link", { name: "INV260007" })[0],
    ).toHaveAttribute("href", "#/invoices/inv%3Ainv-7");
    expect(
      screen.getByText(
        "Left over: $10.00. Ask the Customer: keep it as Credit, or refund it.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Not reprinted.")).toBeInTheDocument();
    expect(screen.getByText("Part matched")).toBeInTheDocument();
  });

  it("TEST-FE-918 a reprint needs a reason, keeps one key for one reason, records it and prints a copy marked REPRINT", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    const paymentsApi = receiptApi();
    paymentsApi.reprint
      .mockRejectedValueOnce(new InvoiceClientError(null, "NETWORK", true))
      .mockResolvedValue(undefined);
    showReceipt(paymentsApi);
    fireEvent.click(await screen.findByRole("button", { name: "Reprint" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      "The copy keeps number RCP260045 and is marked REPRINT. It does not record new money.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Reprint" }));
    expect(within(dialog).getByText("Choose a reason.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "reason_other" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reprint" }));
    expect(
      within(dialog).getByText("Write what happened when the reason is Other."),
    ).toBeInTheDocument();
    expect(paymentsApi.reprint).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText(/^More detail/), {
      target: { value: "Copy for the bank" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reprint" }));
    await within(dialog).findByText(
      "No answer came back, so the reprint may already be recorded. Press Reprint again: it records once.",
    );
    // The reason cannot change after a press with no answer, so the next press is the same record.
    expect(within(dialog).getByLabelText(/^Reason/)).toBeDisabled();
    expect(within(dialog).getByLabelText(/^More detail/)).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reprint" }));
    await screen.findByText("Reprint recorded. Print the copy now.");

    expect(paymentsApi.reprint).toHaveBeenCalledTimes(2);
    const [first, second] = paymentsApi.reprint.mock.calls;
    expect(first?.[0]).toBe("r-1");
    expect(first?.[1]).toBe("Other: Copy for the bank");
    expect(second?.[2]).toBe(first?.[2]);
    expect(paymentsApi.receipt).toHaveBeenCalledTimes(2);
    expect(
      within(screen.getByRole("article")).getByText(/REPRINT/),
    ).toBeInTheDocument();
    // The page prints in an effect after it shows the copy marked REPRINT. On a busy machine the
    // message can be on screen a moment before that effect has run.
    await waitFor(() => {
      expect(print).toHaveBeenCalled();
    });
  });

  it("TEST-FE-919 a missing payment is named, a reversed one is stamped, and Reprint shows only to a person who may reprint", async () => {
    showReceipt({
      receipt: vi.fn(() =>
        Promise.reject(new InvoiceClientError(404, "NOT_FOUND", false)),
      ),
      reprint: vi.fn(),
    });
    await screen.findByText(
      "This payment was not found. It may belong to another Property.",
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    cleanup();

    showReceipt(
      receiptApi({ ...RECEIPT, status: "REVERSED", left: 0, lines: [] }),
      false,
    );
    await screen.findByText(
      "This payment was reversed. The Receipt stays with its number; the money pays nothing.",
    );
    expect(
      within(screen.getByRole("article")).getByText(/REVERSED/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("This payment was reversed, so it pays nothing."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reprint" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Print Receipt" }),
    ).toBeInTheDocument();
  });
});

describe("V1-058 R5c-3 review round 1", () => {
  it("TEST-FE-920 the add-up line warns when the cards do not add up, and the Not matched filter names why the list is empty", async () => {
    showList(api({ ...SUMMARY, received: 120_000 }));
    expect(
      await screen.findByText(
        /The category cards \(\$900\.00\), \$0\.00 refunded and \$100\.00 not matched yet add up to \$1,000\.00, not \$1,200\.00\. Tell the Owner\./,
      ),
    ).toBeInTheDocument();
    cleanup();

    showList(api({ ...SUMMARY, left: 0, rows: [row({})], received: 90_000 }));
    await screen.findByText("RCP260045");
    fireEvent.click(screen.getByRole("button", { name: /^Not matched/ }));
    expect(
      screen.getByText("No payment in this list is waiting to be matched."),
    ).toBeInTheDocument();
  });

  it("TEST-FE-921 once reprinted, Print Receipt prints a copy marked REPRINT on A5, and each new reprint prints again", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {
      // The A5 size is in the page while it prints.
      expect(document.head.textContent).toContain("size: A5");
    });
    const paymentsApi = receiptApi({
      ...RECEIPT,
      reprints: [
        {
          at: "2026-10-20T03:00:00+00:00",
          by: "Chan Sophea",
          reason: "Lost",
        },
      ],
      reprintCount: 1,
    });
    showReceipt(paymentsApi);
    await screen.findByRole("heading", { name: "Receipt RCP260045" });
    expect(
      within(screen.getByRole("article")).getByText(/REPRINT/),
    ).toHaveTextContent("20/10/2026");
    fireEvent.click(screen.getByRole("button", { name: "Print Receipt" }));
    expect(print).toHaveBeenCalledTimes(1);

    for (const round of [2, 3]) {
      fireEvent.click(screen.getByRole("button", { name: "Reprint" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
        target: { value: "reason_copy" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "Reprint" }));
      await waitFor(() => {
        expect(print).toHaveBeenCalledTimes(round);
      });
    }
    expect(paymentsApi.reprint).toHaveBeenCalledTimes(2);
  });

  it("TEST-FE-2277 Receive payment reads the Credit made from the extra money, and an older answer without it as none", async () => {
    const answer = (extra: Record<string, unknown>) =>
      new Response(
        JSON.stringify({
          data: {
            payment: {
              id: "p-2",
              received_currency: "USD",
              received_amount_minor: 45_000,
              usd_accounting_value_cents: 45_000,
            },
            receipt: { receipt_number: "RCP260046" },
            allocations: [],
            left_usd_cents: 0,
            ...extra,
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(answer({ credit_usd_cents: 45_000 }))
      .mockResolvedValueOnce(answer({}));
    vi.stubGlobal("fetch", fetcher);
    Object.defineProperty(document, "cookie", {
      configurable: true,
      value: "__Host-prm_csrf=payments-token",
      writable: true,
    });
    try {
      const input = {} as Parameters<
        ReturnType<typeof createPaymentsApi>["receive"]
      >[1];
      const first = await createPaymentsApi().receive(
        "property-1",
        input,
        "k-1",
      );
      expect([first.left, first.credit]).toEqual([0, 45_000]);
      const older = await createPaymentsApi().receive(
        "property-1",
        input,
        "k-2",
      );
      expect(older.credit).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(document, "cookie");
    }
  });

  it("TEST-FE-922 the Receipt does not print without the Customer names, and a reversed Receipt shows no money waiting", async () => {
    const retry = vi.fn();
    showReceipt(receiptApi(), true, null, true, retry);
    await screen.findByRole("heading", { name: "Receipt RCP260045" });
    expect(
      screen.getByRole("button", { name: "Print Receipt" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reprint" })).toBeDisabled();
    expect(
      screen.getByText(
        "The Customer names could not be loaded, so the Receipt cannot print yet.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalled();

    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                payment_id: "p-1",
                receipt_id: "r-1",
                receipt_number: "RCP260045",
                status: "REVERSED",
                customer_id: "c-lim",
                payment_date: "2026-10-25",
                received_at: "2026-10-25T07:42:00+00:00",
                received_currency: "USD",
                received_amount_minor: 1000,
                usd_cents: 1000,
                system_rate_khr_per_usd: null,
                method_name: "Cash",
                method_code: "CASH",
                reference: null,
                payer_note: null,
                received_by: "Chan Sophea",
                left_usd_cents: 1000,
                lines: [],
                reprints: [],
                reprint_count: 0,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        ),
      ),
    );
    try {
      const view = await createPaymentsApi().receipt("property-1", "p-1");
      expect(view.status).toBe("REVERSED");
      expect(view.left).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// The owner saw a Receipt the list called "Move-out charges" and its page called "Short stay",
// and one the list called "Rent, Services, Deposits" and its page called "Rent".
describe("UI v81 round 9 (owner 12/11/2026) the list and the Receipt page say the same Paid for", () => {
  it("TEST-FE-1937 (owner 12/11/2026) the cards and the list name the type of the Invoice: Short stay, Products, Damage and Other charges take the place of Move-out charges", async () => {
    showList(
      api({
        ...SUMMARY,
        payments: 5,
        received: 115_780,
        kinds: {
          ...SUMMARY.kinds,
          SHORT_STAY: { cents: 5_280, payments: 1 },
          PRODUCTS: { cents: 3_000, payments: 1 },
          DAMAGE: { cents: 6_000, payments: 1 },
          OTHER: { cents: 1_500, payments: 1 },
        },
        rows: [
          row({
            paymentId: "p-8",
            receiptNumber: "RCP260020",
            usdCents: 5_280,
            receivedMinor: 5_280,
            kinds: { SHORT_STAY: 5_280 },
          }),
          row({
            paymentId: "p-9",
            receiptNumber: "RCP260018",
            kinds: { RENT: 36_000, SVC: 4_000, DEPOSIT: 8_000 },
          }),
          row({
            paymentId: "p-10",
            receiptNumber: "RCP260017",
            usdCents: 10_500,
            receivedMinor: 10_500,
            kinds: { PRODUCTS: 3_000, DAMAGE: 6_000, OTHER: 1_500 },
          }),
        ],
      }),
    );
    await screen.findByText("RCP260020");

    // The cards, in order: the four types stand where Move-out charges stood. Operations fix 1:
    // the $0.00 cards are folded until "More cards" is pressed.
    fireEvent.click(screen.getByRole("button", { name: /More cards/ }));
    expect(
      Array.from(
        document.querySelectorAll(
          ".ui-kpis-pay .ui-kpi:not(.ui-kpi-more) .ui-kpi-label",
        ),
      ).map((label) => label.textContent),
    ).toEqual([
      "Total received",
      "Rent",
      "Utilities",
      "Services",
      // Owner 12/11/2026 11:03: the card is named "Late-payment" (it was "Late-payment charges").
      "Late-payment",
      "Deposits",
      "Short stay",
      "Products",
      "Damage",
      "Other charges",
      "Customer Credit",
    ]);
    expect(screen.queryByText(/Move-out charges/)).toBeNull();
    expect(
      screen.getByRole("button", {
        name: /^Short stay: \$52\.80\.$/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /^Other charges: \$15\.00\.$/,
      }),
    ).toBeInTheDocument();
    // The cards still add up to the money received.
    expect(
      screen.getByText(
        /^The category cards \(\$1,057\.80\) and \$100\.00 not matched yet add up to \$1,157\.80\./,
      ),
    ).toBeInTheDocument();

    // The list: what each Receipt paid, in the words its page uses.
    const paidFor = (receipt: string) => {
      const line = screen.getByRole("link", { name: receipt }).closest("tr");
      if (line === null) throw new Error(`No row ${receipt}`);
      return Array.from(line.querySelectorAll(".ui-pf")).map(
        (part) => part.textContent,
      );
    };
    expect(paidFor("RCP260020")).toEqual(["Short stay"]);
    expect(paidFor("RCP260018")).toEqual(["Rent", "Services", "Deposits"]);
    expect(paidFor("RCP260017")).toEqual([
      "Products",
      "Damage",
      "Other charges",
    ]);

    // A card shows only its payments.
    fireEvent.click(screen.getByRole("button", { name: /^Short stay:/ }));
    expect(receiptRows()).toEqual(["RCP260020"]);
    expect(
      screen.getByText(/Showing payments with Short stay\./),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1938 (owner 12/11/2026) the Receipt page lists Rent and Services under a Rent Invoice, as the list names them, and nothing under an Invoice that is one thing", async () => {
    showReceipt(
      receiptApi({
        ...RECEIPT,
        currency: "USD",
        receivedMinor: 53_280,
        usdCents: 53_280,
        rate: null,
        left: 0,
        lines: [
          {
            kind: "INVOICE",
            invoiceId: "inv-7",
            invoiceNumber: "INV260007",
            category: "RENT",
            dueDate: "2026-10-05",
            depositType: null,
            amount: 40_000,
            parts: [
              { kind: "RENT", amount: 36_000 },
              { kind: "SVC", amount: 4_000 },
            ],
          },
          {
            kind: "INVOICE",
            invoiceId: "inv-19",
            invoiceNumber: "INV260019",
            category: "SHORT_STAY",
            dueDate: "2026-11-19",
            depositType: null,
            amount: 5_280,
            parts: [],
          },
          {
            kind: "DEPOSIT",
            invoiceId: null,
            invoiceNumber: null,
            category: null,
            dueDate: null,
            depositType: "SECURITY",
            amount: 8_000,
          },
        ],
      }),
    );
    await screen.findByRole("heading", { name: "Receipt RCP260045" });
    const card = screen.getByRole("heading", {
      name: "Paid for",
    }).parentElement;
    if (card === null) throw new Error("No Paid for card");
    const lines = Array.from(card.querySelectorAll(".ui-apps > li"));
    expect(lines.map((line) => line.textContent)).toEqual([
      "INV260007 · RentDue date 05/10/2026$400.00Rent$360.00Services$40.00",
      "INV260019 · Short stayDue date 19/11/2026$52.80",
      "Deposits$80.00",
    ]);
    const [rent, stay] = lines;
    expect(
      Array.from(rent?.querySelectorAll(".ui-app-parts > li") ?? []).map(
        (part) => part.textContent,
      ),
    ).toEqual(["Rent$360.00", "Services$40.00"]);
    expect(stay?.querySelector(".ui-app-parts")).toBeNull();

    // The printed Receipt is as before: one line for the Invoice, no parts.
    const sheet = screen.getByRole("article");
    expect(within(sheet).queryByText("Services")).toBeNull();
  });

  it("TEST-FE-1939 (owner 12/11/2026) the client reads the new kinds and the parts of an Invoice line; a part that is the Invoice itself gives no parts", async () => {
    const answer = (data: unknown) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(() =>
          Promise.resolve(
            new Response(JSON.stringify({ data }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          ),
        ),
      );
    };
    const card = (usd_cents: number, payments: number) => ({
      usd_cents,
      payments,
    });
    const serverSummary = (kinds: Record<string, unknown>) => ({
      property_id: "property-1",
      from: "2026-11-01",
      to: "2026-11-12",
      truncated: false,
      totals: {
        payments: 1,
        received_usd_cents: 5_280,
        left_usd_cents: 0,
        left_payments: 0,
        refunded_usd_cents: 0,
        riel_received_minor: 0,
        riel_usd_cents: 0,
        kinds,
      },
      rows: [
        {
          payment_id: "p-8",
          receipt_number: "RCP260020",
          payment_date: "2026-11-12",
          received_at: "2026-11-12T04:52:00+07:00",
          customer_id: "c-lim",
          method_name: "Cash",
          method_code: "CASH",
          status: "RECEIVED",
          received_currency: "USD",
          received_amount_minor: 5_280,
          usd_cents: 5_280,
          left_usd_cents: 0,
          refunded_usd_cents: 0,
          kinds: { SHORT_STAY: 5_280 },
        },
      ],
    });
    const kinds = {
      RENT: card(0, 0),
      UTIL: card(0, 0),
      SVC: card(0, 0),
      LATE: card(0, 0),
      DEPOSIT: card(0, 0),
      SHORT_STAY: card(5_280, 1),
      PRODUCTS: card(0, 0),
      DAMAGE: card(0, 0),
      OTHER: card(0, 0),
      CREDIT: card(0, 0),
    };
    const line = (
      invoice_type: string,
      parts: Record<string, number> | undefined,
    ) => ({
      kind: "INVOICE",
      invoice_id: "inv-1",
      invoice_number: "INV260001",
      category: "RENT",
      short_stay: null,
      invoice_type,
      due_date: "2026-11-05",
      amount_usd_cents: 40_000,
      ...(parts === undefined ? {} : { parts }),
    });
    const serverReceipt = (lines: unknown[]) => ({
      payment_id: "p-1",
      receipt_id: "r-1",
      receipt_number: "RCP260045",
      status: "RECEIVED",
      customer_id: "c-lim",
      payment_date: "2026-11-12",
      received_at: "2026-11-12T04:52:00+07:00",
      received_currency: "USD",
      received_amount_minor: 40_000,
      usd_cents: 40_000,
      system_rate_khr_per_usd: null,
      method_name: "Cash",
      method_code: "CASH",
      reference: null,
      payer_note: null,
      received_by: "Chan Sophea",
      left_usd_cents: 0,
      lines,
      reprints: [],
      reprint_count: 0,
    });
    try {
      answer(serverSummary(kinds));
      const summary = await createPaymentsApi().summary(
        "property-1",
        "2026-11-01",
        "2026-11-12",
      );
      expect(summary.kinds.SHORT_STAY).toEqual({ cents: 5_280, payments: 1 });
      expect(summary.kinds.OTHER).toEqual({ cents: 0, payments: 0 });
      expect(summary.rows[0]?.kinds).toEqual({ SHORT_STAY: 5_280 });

      // A database that still sends the old kind is not read as if it were right.
      answer(
        serverSummary(
          Object.fromEntries(
            Object.entries(kinds).map(([kind, value]) => [
              kind === "OTHER" ? "MOVEOUT" : kind,
              value,
            ]),
          ),
        ),
      );
      await expect(
        createPaymentsApi().summary("property-1", "2026-11-01", "2026-11-12"),
      ).rejects.toBeInstanceOf(InvoiceClientError);

      answer(
        serverReceipt([
          // Rent and Services under a Rent Invoice.
          line("RENT", { RENT: 36_000, SERVICE_CHARGES: 4_000 }),
          // Only Rent: the Invoice's own name says it.
          line("RENT", { RENT: 40_000 }),
          // Only its Services were paid: the part says so.
          line("RENT", { SERVICE_CHARGES: 40_000 }),
          // A one-time charge line takes the name of its Invoice's type.
          line("SHORT_STAY", { MISCELLANEOUS_CHARGES: 40_000 }),
          line("DAMAGE", {
            DAMAGE_CHARGES: 30_000,
            MISCELLANEOUS_CHARGES: 10_000,
          }),
          // A database that sends no parts yet.
          line("RENT", undefined),
          {
            kind: "DEPOSIT",
            deposit_type: "SECURITY",
            amount_usd_cents: 8_000,
          },
        ]),
      );
      const receipt = await createPaymentsApi().receipt("property-1", "p-1");
      expect(receipt.lines.map((each) => each.parts)).toEqual([
        [
          { kind: "RENT", amount: 36_000 },
          { kind: "SVC", amount: 4_000 },
        ],
        [],
        [{ kind: "SVC", amount: 40_000 }],
        [],
        [],
        [],
        [],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Operations screen (owner 13/11/2026)", () => {
  it("TEST-FE-2195 (owner 13/11/2026) the $0.00 cards fold behind one More cards card; a pressed card stays shown", async () => {
    showList(
      api({
        ...SUMMARY,
        kinds: {
          ...SUMMARY.kinds,
          SHORT_STAY: { cents: 5_280, payments: 1 },
        },
      }),
    );
    await screen.findByRole("button", { name: /More cards/ });
    const labels = () =>
      Array.from(
        document.querySelectorAll(
          ".ui-kpis-pay .ui-kpi:not(.ui-kpi-more) .ui-kpi-label",
        ),
      ).map((label) => label.textContent);
    const folded = labels();
    expect(folded).toContain("Total received");
    expect(folded).toContain("Short stay");
    expect(folded).not.toContain("Products");
    expect(folded.length).toBeLessThan(11);

    fireEvent.click(screen.getByRole("button", { name: /More cards/ }));
    expect(labels()).toHaveLength(11);
    expect(screen.getByRole("button", { name: /Fewer cards/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    // A card pressed while shown stays on screen after folding again.
    fireEvent.click(screen.getByRole("button", { name: /^Products:/ }));
    fireEvent.click(screen.getByRole("button", { name: /Fewer cards/ }));
    expect(labels()).toContain("Products");
  });

  it("TEST-FE-2198 (owner 16/11/2026) a large screen shows every card and no More cards card", async () => {
    const before = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === "(min-width: 1600px)",
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    try {
      showList(api(SUMMARY));
      await screen.findByRole("button", { name: /^Total received:/ });
      expect(document.querySelectorAll(".ui-kpis-pay .ui-kpi")).toHaveLength(
        11,
      );
      expect(
        screen.queryByRole("button", { name: /More cards/ }),
      ).not.toBeInTheDocument();
    } finally {
      window.matchMedia = before;
    }
  });
});

// Owner decision of 17/11/2026 (full test round 1, finding 3): reverse a payment from its Receipt.
describe("Reverse payment on the Receipt page", () => {
  function reversible(view: ReceiptView = RECEIPT) {
    return {
      ...receiptApi(view),
      reversePayment: vi.fn<NonNullable<PaymentsApi["reversePayment"]>>(() =>
        Promise.resolve(),
      ),
    };
  }

  function showReversible(
    paymentsApi: ReturnType<typeof reversible>,
    mayReverse = true,
  ) {
    render(
      <ReceiptPage
        api={paymentsApi}
        data={DATA}
        language="en"
        mayReprint
        mayReverse={mayReverse}
        namesFailed={false}
        onRetryNames={() => undefined}
        paymentId="p-1"
        propertyId="property-1"
      />,
    );
  }

  it("shows the button only to a person with the reversal rights", async () => {
    showReversible(reversible(), false);
    await screen.findByRole("heading", { name: "Receipt RCP260045" });
    expect(
      screen.queryByRole("button", { name: "Reverse payment" }),
    ).toBeNull();
  });

  it("lists what is undone, asks for a reason and reverses once with the same key", async () => {
    const paymentsApi = reversible();
    showReversible(paymentsApi);
    fireEvent.click(
      await screen.findByRole("button", { name: "Reverse payment" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("INV260009: owed again"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("$490.00")).toBeInTheDocument();
    const submit = within(dialog).getByRole("button", {
      name: "Reverse payment",
    });
    fireEvent.click(submit);
    expect(
      await within(dialog).findByText("Choose a reason."),
    ).toBeInTheDocument();
    expect(paymentsApi.reversePayment).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: "rv_wrong_method" },
    });
    fireEvent.click(submit);
    await waitFor(() => {
      expect(paymentsApi.reversePayment).toHaveBeenCalledTimes(1);
    });
    expect(paymentsApi.reversePayment).toHaveBeenCalledWith(
      "p-1",
      "Wrong payment method",
      expect.any(String),
    );
  });

  it("refuses in the window when the payment also paid a Security Deposit", async () => {
    const paymentsApi = reversible({
      ...RECEIPT,
      lines: [
        ...RECEIPT.lines,
        {
          kind: "DEPOSIT",
          invoiceId: null,
          invoiceNumber: null,
          category: null,
          dueDate: null,
          depositType: "SECURITY",
          amount: 45_000,
        },
      ],
    });
    showReversible(paymentsApi);
    fireEvent.click(
      await screen.findByRole("button", { name: "Reverse payment" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/also paid a Security Deposit/),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "Reverse payment" }),
    ).toBeNull();
  });

  it("keeps the same key after no answer, so pressing again reverses once", async () => {
    const paymentsApi = reversible();
    paymentsApi.reversePayment
      .mockRejectedValueOnce(new InvoiceClientError(null, "NETWORK", true))
      .mockResolvedValueOnce(undefined);
    showReversible(paymentsApi);
    fireEvent.click(
      await screen.findByRole("button", { name: "Reverse payment" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: "rv_wrong_amount" },
    });
    const submit = within(dialog).getByRole("button", {
      name: "Reverse payment",
    });
    fireEvent.click(submit);
    expect(
      await within(dialog).findByText(/may already be reversed/),
    ).toBeInTheDocument();
    fireEvent.click(submit);
    await waitFor(() => {
      expect(paymentsApi.reversePayment).toHaveBeenCalledTimes(2);
    });
    const keys = paymentsApi.reversePayment.mock.calls.map((call) => call[2]);
    expect(keys[1]).toBe(keys[0]);
  });
});

describe("One page header (UI standard, DL-388)", () => {
  it("TEST-FE-2771 (UX-06, UX-12) Payments: the period switch is a row under the page header, never in it, and Receive payment is the head's button; on a Receipt the red Reverse payment is the leftmost head button", async () => {
    showList();
    await screen.findByText("RCP260045");
    const head = document.querySelector("header.ui-pagehead");
    if (!(head instanceof HTMLElement)) throw new Error("no page header");
    const period = screen.getByRole("group", { name: "Period" });
    expect(head).not.toContainElement(period);
    // The switch is the next thing after the header.
    expect(head.nextElementSibling).toBe(period);
    expect(
      within(period)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["All", "Today", "This month", "Last month", "Custom range"]);
    expect(
      within(head).getByRole("link", { name: "Receive payment" }),
    ).toHaveClass("ui-btn", "primary");
    // The page writes no title of its own: the shell names the page.
    expect(screen.queryByRole("heading", { name: "Payments" })).toBeNull();
    cleanup();

    render(
      <ReceiptPage
        api={{
          ...receiptApi(RECEIPT),
          reversePayment: vi.fn<NonNullable<PaymentsApi["reversePayment"]>>(
            () => Promise.resolve(),
          ),
        }}
        data={DATA}
        language="en"
        mayReprint
        mayReverse
        namesFailed={false}
        onRetryNames={() => undefined}
        paymentId="p-1"
        propertyId="property-1"
      />,
    );
    const reverse = await screen.findByRole("button", {
      name: "Reverse payment",
    });
    expect(reverse).toHaveClass("danger");
    const row = reverse.parentElement;
    expect(row).toHaveClass("ui-pagehead-actions");
    expect(
      [...(row?.children ?? [])].map((button) => button.textContent),
    ).toEqual(["Reverse payment", "Reprint", "Print Receipt"]);
  });
});

/** The buttons of the Receipt head, in screen order, as "filled: <text>", "red: <text>" or "plain: <text>". */
function headRow(): string[] {
  const row = document.querySelector(".ui-pagehead-actions");
  if (row === null) throw new Error("no .ui-pagehead-actions row found");
  return [...row.children].map((element) => {
    const kind = element.classList.contains("primary")
      ? "filled"
      : element.classList.contains("danger")
        ? "red"
        : "plain";
    return `${kind}: ${element.textContent.trim()}`;
  });
}

describe("UX-10 Receipt: Print Receipt is the filled main action", () => {
  it("TEST-FE-2778 (UX-09, UX-10, UX-12) the Receipt head puts the filled Print Receipt rightmost, the red Reverse payment leftmost and Reprint between, in English and Khmer", async () => {
    for (const language of ["en", "km"] as const) {
      // A person who may reverse and reprint.
      cleanup();
      render(
        <ReceiptPage
          api={{
            ...receiptApi(RECEIPT),
            reversePayment: vi.fn<NonNullable<PaymentsApi["reversePayment"]>>(
              () => Promise.resolve(),
            ),
          }}
          data={DATA}
          language={language}
          mayReprint
          mayReverse
          namesFailed={false}
          onRetryNames={() => undefined}
          paymentId="p-1"
          propertyId="property-1"
        />,
      );
      await screen.findByRole("button", { name: pyt(language, "rc_reverse") });
      const full = headRow();
      expect
        .soft(
          full,
          `Receipt head (${language}, manager): the filled Print Receipt must be last; found ${full.join(" | ")}`,
        )
        .toEqual([
          `red: ${pyt(language, "rc_reverse")}`,
          `plain: ${pyt(language, "rc_reprint")}`,
          `filled: ${pyt(language, "rc_print")}`,
        ]);
      const filled = document.querySelectorAll(".ui-btn.primary").length;
      expect
        .soft(
          filled,
          `Receipt page (${language}): exactly one filled button expected; found ${String(filled)}`,
        )
        .toBe(1);

      // A person who may neither reverse nor reprint.
      cleanup();
      render(
        <ReceiptPage
          api={receiptApi(RECEIPT)}
          data={DATA}
          language={language}
          mayReprint={false}
          namesFailed={false}
          onRetryNames={() => undefined}
          paymentId="p-1"
          propertyId="property-1"
        />,
      );
      await screen.findByRole("button", { name: pyt(language, "rc_print") });
      const alone = headRow();
      expect
        .soft(
          alone,
          `Receipt head (${language}, no rights): Print Receipt alone must be filled; found ${alone.join(" | ")}`,
        )
        .toEqual([`filled: ${pyt(language, "rc_print")}`]);
    }
  });
});

/** The buttons of a dialog, in screen order, as "filled: <text>", "red: <text>" or "plain: <text>". */
function dialogRow(dialog: HTMLElement): string[] {
  const row = dialog.querySelector(".ui-dlg-buttons");
  if (row === null) throw new Error("no .ui-dlg-buttons row in the dialog");
  return [...row.children].map((element) => {
    const kind = element.classList.contains("primary")
      ? "filled"
      : element.classList.contains("danger")
        ? "red"
        : "plain";
    return `${kind}: ${element.textContent.trim()}`;
  });
}

describe("UX-10, UX-11 Receipt: the Reverse payment dialog undoes a record", () => {
  it("TEST-FE-2888 (UX-10, UX-11) Reverse payment on a Receipt: the dialog's button is red and rightmost, with Cancel to its left and no filled button", async () => {
    render(
      <ReceiptPage
        api={{
          ...receiptApi(RECEIPT),
          reversePayment: vi.fn<NonNullable<PaymentsApi["reversePayment"]>>(
            () => Promise.resolve(),
          ),
        }}
        data={DATA}
        language="en"
        mayReprint
        mayReverse
        namesFailed={false}
        onRetryNames={() => undefined}
        paymentId="p-1"
        propertyId="property-1"
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Reverse payment" }),
    );
    const dialog = await screen.findByRole("dialog");
    const found = dialogRow(dialog);
    expect
      .soft(
        found,
        `Reverse payment dialog: the buttons must be Cancel, then a red Reverse payment, with no filled button; found ${found.join(" | ")}`,
      )
      .toEqual(["plain: Cancel", "red: Reverse payment"]);
    const filled = dialog.querySelectorAll(".ui-btn.primary").length;
    expect
      .soft(
        filled,
        `Reverse payment dialog: no filled button expected; found ${String(filled)}`,
      )
      .toBe(0);
  });
});

/** One read of the Receipt, which answers or fails only when the test says so. */
function lateReceipt(view: ReceiptView) {
  let resolve: (found: ReceiptView) => void = () => undefined;
  let reject: (reason: Error) => void = () => undefined;
  const promise = new Promise<ReceiptView>((done, failed) => {
    resolve = done;
    reject = failed;
  });
  const finish = (end: () => void) =>
    act(async () => {
      end();
      await promise.catch(() => undefined);
    });
  return {
    read: () => promise,
    answer: () =>
      finish(() => {
        resolve(view);
      }),
    fail: () =>
      finish(() => {
        reject(new Error("offline"));
      }),
  };
}

/** Presses the first button with these words, inside the open dialog when there is one. */
async function pressButton(name: string) {
  const place = screen.queryByRole("dialog") ?? document;
  const button = [...place.querySelectorAll("button")].find(
    (entry) => entry.textContent.trim() === name,
  );
  await act(async () => {
    if (button !== undefined) fireEvent.click(button);
    await new Promise((done) => {
      setTimeout(done, 0);
    });
  });
}

describe("UX-45 the Receipt stays when the read after a reprint or a reversal fails", () => {
  it("TEST-FE-2951 (UX-45) after a reversal the Receipt shows Reversed at once, does not print until the new read answers, and stays when that read fails, with a notice and Retry that say not to reverse it again; after a reprint the Receipt stays too, says that the reprint is recorded and that the newest one is not in the list yet, and Reprint is off", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    const REVERSED_NOT_READ =
      "This payment is reversed. Do not reverse it again. The Receipt could not be loaded again, so it cannot print yet.";
    const REPRINT_NOT_READ =
      "The reprint is recorded. Do not record it again. The Receipt could not be loaded again, so this page may be old.";
    const NEWEST_NOT_LISTED = "The newest reprint is not in this list yet.";
    const FAILED =
      "This could not be loaded. Check the connection and try again.";

    const button = (name: string) => {
      const found = [...document.querySelectorAll("button")].find(
        (entry) => entry.textContent.trim() === name,
      );
      return `${name} ${found === undefined ? "not there" : found.disabled ? "off" : "on"}`;
    };
    /** The notice about the failed read, and if it has Retry. */
    const readNotice = () => {
      const notice = [...document.querySelectorAll(".ui-notice")].find(
        (entry) => entry.textContent.includes("could not be loaded"),
      );
      if (notice === undefined) return "no notice of a failed read";
      const retry = [...notice.querySelectorAll("button")].some(
        (entry) => entry.textContent.trim() === "Retry",
      );
      return `the notice "${notice.querySelector("p")?.textContent.trim() ?? ""}" ${retry ? "with" : "without"} Retry`;
    };
    const noticeWith = (text: string | null) =>
      text === null
        ? "no notice of a failed read"
        : `the notice "${text}" with Retry`;
    const cardText = (headingId: string) =>
      document.getElementById(headingId)?.closest("section")?.textContent ?? "";

    const expectPage = (where: string, wanted: string, found: string) => {
      const page =
        document.querySelector("article.doc") === null
          ? `no Receipt, only ${readNotice()}`
          : found;
      expect
        .soft(page, `${where}: expected ${wanted}; found ${page}`)
        .toBe(wanted);
    };
    const open = async (
      reads: readonly ReturnType<typeof lateReceipt>[],
      view: ReceiptView = RECEIPT,
    ) => {
      cleanup();
      print.mockClear();
      const paymentsApi = {
        ...receiptApi(view),
        reversePayment: vi.fn<NonNullable<PaymentsApi["reversePayment"]>>(() =>
          Promise.resolve(),
        ),
      };
      paymentsApi.receipt
        .mockReset()
        .mockImplementation(() =>
          Promise.reject(new Error("a read that the test does not expect")),
        )
        .mockResolvedValueOnce(view);
      for (const { read } of reads)
        paymentsApi.receipt.mockImplementationOnce(read);
      render(
        <ReceiptPage
          api={paymentsApi}
          data={DATA}
          language="en"
          mayReprint
          mayReverse
          namesFailed={false}
          onRetryNames={() => undefined}
          paymentId="p-1"
          propertyId="property-1"
        />,
      );
      await screen.findByRole("heading", { name: "Receipt RCP260045" });
      return paymentsApi;
    };
    /** Opens the window of this step, chooses a reason and presses its button. */
    const confirm = async (name: string, reason: string) => {
      await pressButton(name);
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
        target: { value: reason },
      });
      await pressButton(name);
    };

    // 1. A reversal. The amounts that the money paid go at once, on the paper and in the card.
    const reversedWords = (status: string, prints: string, notice: string) =>
      `the Receipt "${status}", 0 line(s) of what it paid, Print Receipt ${prints}, Reprint ${prints}, Reverse payment not there and ${notice}`;
    const reversedNow = () => {
      const head = document.querySelector("header.ui-pagehead")?.textContent;
      const stamp = document.querySelector("article.doc .stamp") !== null;
      const status = `${head?.includes("Reversed") === true ? "Reversed" : "not Reversed"}, ${stamp ? "with" : "without"} the stamp`;
      const lines =
        document.querySelectorAll("article.doc tbody tr").length +
        (document
          .getElementById("h-mt")
          ?.closest("section")
          ?.querySelectorAll(".ui-apps > li").length ?? 0) +
        (cardText("h-mt").includes("Left over") ? 1 : 0);
      return `the Receipt "${status}", ${String(lines)} line(s) of what it paid, ${button("Print Receipt")}, ${button("Reprint")}, ${button("Reverse payment")} and ${readNotice()}`;
    };
    const STAMPED = "Reversed, with the stamp";
    const reversedView: ReceiptView = {
      ...RECEIPT,
      status: "REVERSED",
      left: 0,
      lines: [],
    };
    const expectReversed = (
      where: string,
      prints: "on" | "off",
      notice: string | null,
    ) => {
      expectPage(
        where,
        reversedWords(STAMPED, prints, noticeWith(notice)),
        reversedNow(),
      );
    };

    let second = lateReceipt(reversedView);
    let third = lateReceipt(reversedView);
    let fourth = lateReceipt(reversedView);
    let paymentsApi = await open([second, third, fourth]);
    await confirm("Reverse payment", "rv_wrong_amount");
    expect(paymentsApi.reversePayment).toHaveBeenCalledTimes(1);
    expectReversed("after a reversal, the second read runs", "off", null);
    await second.fail();
    let where = "after a reversal, the second read fails";
    expectReversed(where, "off", REVERSED_NOT_READ);
    await pressButton("Retry");
    expectReversed(`${where}, Retry runs`, "off", null);
    await third.fail();
    expectReversed(`${where}, Retry fails too`, "off", REVERSED_NOT_READ);
    await pressButton("Retry");
    await fourth.answer();
    expectReversed(`${where}, then Retry answers`, "on", null);
    expect(paymentsApi.reversePayment).toHaveBeenCalledTimes(1);

    // The second read answers at once.
    second = lateReceipt(reversedView);
    await open([second]);
    await confirm("Reverse payment", "rv_wrong_amount");
    await second.answer();
    expectReversed("after a reversal, the second read answers", "on", null);

    // 2. A reprint, the first one of this Receipt and a later one.
    const earlier = {
      at: "2026-10-20T03:00:00+00:00",
      by: "Test Staff",
      reason: "Customer asked for another copy",
    };
    const newest = {
      at: "2026-10-26T03:00:00+00:00",
      by: "Test Staff",
      reason: "Customer lost the Receipt",
    };
    for (const before of [[], [earlier]]) {
      const view = {
        ...RECEIPT,
        reprints: before,
        reprintCount: before.length,
      };
      const after = {
        ...RECEIPT,
        reprints: [...before, newest],
        reprintCount: before.length + 1,
      };
      const reprintWords = (
        listed: number,
        newestMissing: boolean,
        reprint: string,
        notice: string,
      ) =>
        `the Receipt marked REPRINT and printed 1 time(s), ${String(listed)} reprint(s) in the list, ${newestMissing ? "with" : "without"} the words that the newest one is not in it, without "Not reprinted.", Print Receipt on, Reprint ${reprint} and ${notice}`;
      const expectReprint = (
        at: string,
        listed: number,
        newestMissing: boolean,
        /** null: not checked, while the second read runs. */
        reprint: "on" | "off" | null,
        notice: string | null,
      ) => {
        const list = cardText("h-rr");
        const marked =
          document.querySelector("article.doc .reprint") === null
            ? "not marked"
            : "marked";
        const reprintNow =
          reprint === null ? "Reprint not checked" : button("Reprint");
        expectPage(
          at,
          reprintWords(
            listed,
            newestMissing,
            reprint ?? "not checked",
            noticeWith(notice),
          ),
          `the Receipt ${marked} REPRINT and printed ${String(print.mock.calls.length)} time(s), ${String(list.split("by Test Staff:").length - 1)} reprint(s) in the list, ${list.includes(NEWEST_NOT_LISTED) ? "with" : "without"} the words that the newest one is not in it, ${list.includes("Not reprinted.") ? "with" : "without"} "Not reprinted.", ${button("Print Receipt")}, ${reprintNow} and ${readNotice()}`,
        );
      };
      const which =
        before.length === 0 ? "the first reprint" : "a second reprint";
      second = lateReceipt(after);
      third = lateReceipt(after);
      fourth = lateReceipt(after);
      paymentsApi = await open([second, third, fourth], view);
      await confirm("Reprint", "reason_lost");
      expect(paymentsApi.reprint).toHaveBeenCalledTimes(1);
      expectReprint(
        `after ${which}, the second read runs`,
        before.length,
        true,
        null,
        null,
      );
      await second.fail();
      where = `after ${which}, the second read fails`;
      expectReprint(where, before.length, true, "off", REPRINT_NOT_READ);
      await pressButton("Retry");
      expectReprint(`${where}, Retry runs`, before.length, true, null, null);
      await third.fail();
      expectReprint(
        `${where}, Retry fails too`,
        before.length,
        true,
        "off",
        REPRINT_NOT_READ,
      );
      await pressButton("Retry");
      await fourth.answer();
      expectReprint(
        `${where}, then Retry answers`,
        before.length + 1,
        false,
        "on",
        null,
      );
      expect(paymentsApi.reprint).toHaveBeenCalledTimes(1);
    }

    // 3. A first read that fails has no Receipt to keep: the page says so, with Retry.
    cleanup();
    showReceipt({
      receipt: vi.fn(() => Promise.reject(new Error("offline"))),
      reprint: vi.fn(),
    });
    await screen.findByText(FAILED);
    expectPage(
      "the first read fails",
      `no Receipt, only ${noticeWith(FAILED)}`,
      "a Receipt",
    );
  });
});

/** A browser moves the focus to the button that is pressed; `fireEvent.click` does not. */
function focusPressed(event: Event): void {
  if (event.target instanceof Element) event.target.closest("button")?.focus();
}

describe("UX-45 Reprint and Reverse payment after no clear answer", () => {
  beforeEach(() => {
    document.addEventListener("click", focusPressed, true);
    vi.spyOn(window, "print").mockImplementation(() => undefined);
  });

  afterEach(() => {
    document.removeEventListener("click", focusPressed, true);
  });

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
  const UNREADABLE = error(
    "an answer that cannot be read",
    200,
    "INVALID_RESPONSE",
    true,
  );
  const NEVER_SENT = error(
    "a press that is never sent",
    null,
    "CSRF_UNAVAILABLE",
  );
  const CONFLICT = error("a 409", 409, "CONFLICT");
  const REUSED_KEY = error(
    "a 409 for a reused key",
    409,
    "IDEMPOTENCY_KEY_REUSED",
  );
  const BLOCKED = error(
    "a 409 that the payment is in use",
    409,
    "PAYMENT_REVERSAL_BLOCKED",
  );
  const NO_RIGHT = error("a 403", 403, "FORBIDDEN");
  const NOT_FOUND = error("a 404", 404, "NOT_FOUND");
  const REFUSALS = [
    error("a 401", 401, "UNAUTHENTICATED"),
    NO_RIGHT,
    NOT_FOUND,
    CONFLICT,
    error("a 412", 412, "PRECONDITION_FAILED"),
    error("a 422", 422, "VALIDATION_ERROR"),
  ];
  const SAVED: Answer = { how: "saved", give: () => Promise.resolve() };

  const reversedView: ReceiptView = {
    ...RECEIPT,
    status: "REVERSED",
    left: 0,
    lines: [],
  };
  const reprintedView: ReceiptView = {
    ...RECEIPT,
    reprints: [
      {
        at: "2026-10-26T03:00:00+00:00",
        by: "Test Staff",
        reason: "Other: Test detail",
      },
    ],
    reprintCount: 1,
  };

  const STEPS = [
    {
      name: "Reprint",
      command: "reprint",
      again:
        "No answer came back, so the reprint may already be recorded. Press Reprint again: it records once.",
      refused: "The reprint was not recorded. Try again.",
      notKnown:
        "It is not known if the reprint was recorded. Press Cancel and check the list of reprints before you try again.",
      notRead:
        "It is not known if the reprint was recorded, and the Receipt could not be loaded again. This page may be old. Press Retry.",
      savedView: reprintedView,
    },
    {
      name: "Reverse payment",
      command: "reversePayment",
      again:
        "No answer came back, so the payment may already be reversed. Press Reverse again: it reverses once.",
      refused: "The payment was not reversed. Try again.",
      notKnown:
        "It is not known if this payment was reversed. Press Cancel and check the Receipt before you try again.",
      notRead:
        "It is not known if this payment was reversed, and the Receipt could not be loaded again. This page may be old. Press Retry.",
      savedView: reversedView,
    },
  ] as const;
  type Step = (typeof STEPS)[number];
  /** Reverse payment, refused at its first press because the payment changed (task T118). */
  const PAYMENT_CHANGED =
    "This payment changed meanwhile, so this press changed nothing. Press Cancel and check the Receipt before you try again.";

  const buttonIn = (place: ParentNode, name: string) => {
    const found = [...place.querySelectorAll("button")].find(
      (entry) => entry.textContent.trim() === name,
    );
    return `${name} ${found === undefined ? "not there" : found.disabled ? "off" : "on"}`;
  };

  /** The open window: its message, its buttons and its reason. */
  const windowNow = (step: Step) => {
    const dialog = screen.queryByRole("dialog");
    if (dialog === null) return "no window";
    const says = [...dialog.querySelectorAll('[role="alert"] p')]
      .map((entry) => `"${entry.textContent.trim()}"`)
      .join(" and ");
    const reason = dialog.querySelector("select");
    return `${says === "" ? "no message" : says}, button ${buttonIn(dialog, step.name)}, ${buttonIn(dialog, "Cancel")}, reason ${reason === null ? "not there" : reason.disabled ? "locked" : "open"}`;
  };
  const windowWith = (
    step: Step,
    says: string | null,
    button: "on" | "off" | "not there",
    reason: "open" | "locked" | "not there",
  ) =>
    `${says === null ? "no message" : `"${says}"`}, button ${step.name} ${button}, Cancel on, reason ${reason}`;

  /** What is chosen and written as the reason. */
  const reasonNow = () => {
    const dialog = screen.queryByRole("dialog");
    return `"${dialog?.querySelector("select")?.value ?? ""}" with "${dialog?.querySelector("textarea")?.value ?? ""}"`;
  };

  /** What is wrong, one line for each fault; `report` makes one failure of them. */
  let faults: string[] = [];
  beforeEach(() => {
    faults = [];
  });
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

  /** The Receipt page. Its reads can be held, and each press gets the answer of the test. */
  const openPage = async (step: Step) => {
    cleanup();
    let view = RECEIPT;
    let held = false;
    let waiting: {
      resolve: (found: ReceiptView) => void;
      reject: (reason: Error) => void;
    }[] = [];
    let answer = SAVED;
    const paymentsApi = {
      receipt: vi.fn<PaymentsApi["receipt"]>(() =>
        held
          ? new Promise<ReceiptView>((resolve, reject) => {
              waiting.push({ resolve, reject });
            })
          : Promise.resolve(view),
      ),
      reprint: vi.fn<PaymentsApi["reprint"]>(() => answer.give()),
      reversePayment: vi.fn<NonNullable<PaymentsApi["reversePayment"]>>(() =>
        answer.give(),
      ),
    };
    render(
      <ReceiptPage
        api={paymentsApi}
        data={DATA}
        language="en"
        mayReprint
        mayReverse
        namesFailed={false}
        onRetryNames={() => undefined}
        paymentId="p-1"
        propertyId="property-1"
      />,
    );
    await screen.findByRole("heading", { name: "Receipt RCP260045" });
    const sent = paymentsApi[step.command].mock.calls;
    return {
      sent,
      reads: () => paymentsApi.receipt.mock.calls.length,
      reading: () => waiting.length > 0,
      hold: () => {
        held = true;
      },
      /** The open reads get this Receipt, and so does each later read; or the open reads fail. */
      settle: async (end: ReceiptView | "fail") => {
        for (const one of waiting)
          if (end === "fail") one.reject(new Error("offline"));
          else one.resolve(end);
        waiting = [];
        if (end !== "fail") {
          view = end;
          held = false;
        }
        await act(async () => {
          await new Promise((done) => {
            setTimeout(done, 0);
          });
        });
      },
      /** Presses the button in the window; a reason that is open is filled in first. */
      press: async (next: Answer) => {
        answer = next;
        const dialog = screen.queryByRole("dialog");
        const reason = dialog?.querySelector("select");
        const more = dialog?.querySelector("textarea");
        if (reason && more && !reason.disabled) {
          fireEvent.change(reason, { target: { value: "reason_other" } });
          fireEvent.change(more, { target: { value: "Test detail" } });
        }
        await pressButton(step.name);
      },
      /** The key of a press beside the key of the first one. */
      keyOf: (press: number) => {
        const key = sent[press]?.[2];
        if (key === undefined) return "not sent";
        return key === sent[0]?.[2] ? "the same key" : "another key";
      },
    };
  };

  it("TEST-FE-2957 (UX-45, DL-397) Reprint and Reverse payment: after a press with no clear answer a later refusal says that it is not known, never that it was not recorded or not reversed, and turns the button off; no answer again, or a press that is never sent, keeps the button on; the reason stays locked, and every press sends the same key and reason; a refusal with nothing unknown before it says what it said, but in Reverse payment a refusal with words of its own says those, and a first conflict says that the payment changed and turns the button off", async () => {
    for (const step of STEPS) {
      const reverses = step.command === "reversePayment";
      const plain = windowWith(step, step.refused, "on", "open");
      const conflict = reverses
        ? windowWith(step, PAYMENT_CHANGED, "off", "not there")
        : plain;
      const again = windowWith(step, step.again, "on", "locked");
      const notKnown = windowWith(step, step.notKnown, "off", "locked");
      const rows: [presses: Answer[], wanted: string, sent?: number][] = [
        // Nothing is unknown. Reverse payment has words of its own for a 404 (TEST-FE-2999).
        ...[...REFUSALS, NEVER_SENT]
          .filter((refusal) => !reverses || refusal !== NOT_FOUND)
          .map((refusal): [Answer[], string] => [
            [refusal],
            refusal === CONFLICT ? conflict : plain,
          ]),
        // In Reverse payment the button is off, so the second press sends nothing.
        [[CONFLICT, CONFLICT], conflict, reverses ? 1 : 2],
        // One press got no clear answer.
        ...[NO_ANSWER, NOT_READY, UNREADABLE].flatMap(
          (unclear): [Answer[], string][] => [
            [[unclear], again],
            [[unclear, CONFLICT], notKnown],
          ],
        ),
        ...[...REFUSALS, REUSED_KEY]
          .filter((refusal) => refusal !== CONFLICT)
          .map((refusal): [Answer[], string] => [
            [NO_ANSWER, refusal],
            notKnown,
          ]),
        [[NO_ANSWER, NOT_READY], again],
        [[NO_ANSWER, NEVER_SENT], again],
        [[NO_ANSWER, NEVER_SENT, NO_RIGHT], notKnown],
        [[reverses ? NO_RIGHT : CONFLICT, NO_ANSWER, CONFLICT], notKnown],
        [[NO_ANSWER, SAVED], "no window"],
      ];
      if (reverses)
        rows.push(
          [
            [BLOCKED],
            windowWith(
              step,
              "This payment also paid a Security Deposit, its Customer Credit was used, or it was refunded. Undo those first, then reverse the payment.",
              "not there",
              "not there",
            ),
          ],
          [[NO_ANSWER, BLOCKED], notKnown],
        );
      for (const [presses, wanted, sent = presses.length] of rows) {
        const where = `${step.name}, ${presses.map(({ how }) => how).join(" and then ")}`;
        const page = await openPage(step);
        await pressButton(step.name);
        for (const one of presses) await page.press(one);
        check(where, wanted, windowNow(step));
        const keys = new Set(page.sent.map((call) => call[2])).size;
        const reasons = new Set(page.sent.map((call) => call[1])).size;
        check(
          `${where}, what was sent`,
          `${String(sent)} time(s), 1 key(s), 1 reason(s)`,
          `${String(page.sent.length)} time(s), ${String(keys)} key(s), ${String(reasons)} reason(s)`,
        );
      }

      // The next press is still running.
      const page = await openPage(step);
      await pressButton(step.name);
      await page.press(NO_ANSWER);
      await page.press({
        how: "still running",
        give: () => new Promise<void>(() => undefined),
      });
      check(
        `${step.name}, no answer, while the next press runs: the reason`,
        "locked",
        screen.queryByRole("dialog")?.querySelector("select")?.disabled === true
          ? "locked"
          : "open",
      );
      report(`${step.name}, each answer to a press`);
    }
  });

  it("TEST-FE-2959 (UX-42, UX-45, DL-397) Reprint and Reverse payment: Cancel or Escape after no clear answer reads the Receipt again; the Receipt stays, with its three buttons off until a read works, and a read that fails says so with Retry; the window opens again with the same reason, locked, and the same key until a press goes through; after a refusal with nothing unknown before it nothing is read and the window opens empty, but after a first conflict in Reverse payment the Receipt is read again too", async () => {
    const buttons = (reverse: string, others: "on" | "off") =>
      `Reverse payment ${reverse}, Reprint ${others}, Print Receipt ${others}`;
    /** The Receipt on the page, what is said about its read, and its three buttons. */
    const pageNow = () => {
      if (document.querySelector("article.doc") === null) return "no Receipt";
      const head = document.querySelector("header.ui-pagehead")?.textContent;
      const listed =
        document
          .getElementById("h-rr")
          ?.closest("section")
          ?.querySelectorAll("li").length ?? 0;
      const says = [
        ...[...document.querySelectorAll("p")]
          .filter((entry) => entry.textContent.trim() === "Loading…")
          .map(() => '"Loading…"'),
        ...[...document.querySelectorAll(".ui-notice")]
          .filter((entry) => entry.textContent.includes("could not be loaded"))
          .map(
            (entry) =>
              `"${entry.querySelector("p")?.textContent.trim() ?? ""}" ${buttonIn(entry, "Retry")}`,
          ),
      ].join(" and ");
      return `the Receipt ${head?.includes("Reversed") === true ? "Reversed" : "not Reversed"}, ${String(listed)} reprint(s) in the list, ${says === "" ? "no words about its read" : says}, ${["Reverse payment", "Reprint", "Print Receipt"].map((name) => buttonIn(document, name)).join(", ")}`;
    };
    const pageWith = (view: ReceiptView, says: string | null, shown: string) =>
      `the Receipt ${view.status === "REVERSED" ? "Reversed" : "not Reversed"}, ${String(view.reprints.length)} reprint(s) in the list, ${says ?? "no words about its read"}, ${shown}`;
    /** "kept", or "lost": nothing has the focus, or a button that is off. */
    const focusState = () => {
      const place = document.activeElement;
      if (place === null || place === document.body) return "lost";
      return place instanceof HTMLButtonElement && place.disabled
        ? "lost"
        : "kept";
    };
    const close = async (how: "Cancel" | "Escape") => {
      if (how === "Cancel") {
        await pressButton("Cancel");
        return;
      }
      await act(async () => {
        fireEvent.keyDown(document, { key: "Escape" });
        await Promise.resolve();
      });
    };
    const REASON = '"reason_other" with "Test detail"';

    for (const step of STEPS) {
      const again = windowWith(step, step.again, "on", "locked");
      const cases: [
        presses: Answer[],
        how: "Cancel" | "Escape",
        saved: boolean,
      ][] = [
        [[NO_ANSWER], "Cancel", true],
        [[NO_ANSWER], "Escape", false],
        [[NO_ANSWER, CONFLICT], "Cancel", false],
      ];
      for (const [presses, how, saved] of cases) {
        const where = `${step.name}, ${presses.map((one) => one.how).join(" and then ")}, then ${how}`;
        const sees = (moment: string, wanted: string) => {
          check(`${where}, ${moment}`, wanted, pageNow());
          check(`${where}, ${moment}, the focus`, "kept", focusState());
        };
        const page = await openPage(step);
        await pressButton(step.name);
        for (const one of presses) await page.press(one);
        page.hold();
        await close(how);
        check(`${where}, the window`, "no window", windowNow(step));
        check(
          where,
          "2 read(s) of the Receipt",
          `${String(page.reads())} read(s) of the Receipt`,
        );
        const reading = pageWith(RECEIPT, '"Loading…"', buttons("off", "off"));
        const failed = pageWith(
          RECEIPT,
          `"${step.notRead}" Retry on`,
          buttons("off", "off"),
        );
        sees("the read runs", reading);
        const view = saved ? step.savedView : RECEIPT;
        const read = pageWith(
          view,
          null,
          buttons(view.status === "REVERSED" ? "not there" : "on", "on"),
        );
        // With no read there is nothing to wait for; the checks above name that fault.
        if (page.reading()) {
          await page.settle("fail");
          sees("the read fails", failed);
          await pressButton("Retry");
          sees("the read fails, and Retry runs", reading);
          await page.settle("fail");
          sees("the read fails, and Retry fails too", failed);
          await pressButton("Retry");
        }
        await page.settle(view);
        sees("the Receipt is read", read);
        check(
          `${where}, the times it was sent`,
          String(presses.length),
          String(page.sent.length),
        );
        // A payment that is reversed has no Reverse payment button.
        if (view.status === "REVERSED") continue;

        // The window opens again: a refusal, Cancel, and then a press that goes through.
        await pressButton(step.name);
        check(`${where}, opened again`, again, windowNow(step));
        check(`${where}, opened again, the reason`, REASON, reasonNow());
        await page.press(NO_RIGHT);
        check(
          `${where}, opened again and then a 403`,
          windowWith(step, step.notKnown, "off", "locked"),
          windowNow(step),
        );
        check(
          `${where}, opened again, the key`,
          "the same key",
          page.keyOf(presses.length),
        );
        await close("Cancel");
        await page.settle(view);
        await pressButton(step.name);
        check(`${where}, opened a third time`, again, windowNow(step));
        await page.press(SAVED);
        check(
          `${where}, opened a third time, the key`,
          "the same key",
          page.keyOf(presses.length + 1),
        );
        check(`${where}, saved at last`, "no window", windowNow(step));
        await page.settle(step.savedView);
        if (step.command === "reversePayment") continue;

        // The first reprint is settled, so the next one is a new one.
        await pressButton(step.name);
        check(
          `${where}, saved at last and opened once more`,
          windowWith(step, null, "on", "open"),
          windowNow(step),
        );
        check(
          `${where}, saved at last and opened once more, the reason`,
          '"" with ""',
          reasonNow(),
        );
        await page.press(SAVED);
        check(
          `${where}, saved at last and opened once more, the key`,
          "another key",
          page.keyOf(presses.length + 2),
        );
      }

      // Nothing is unknown: the page stays as it is, and the window opens empty.
      for (const refusal of [CONFLICT, NEVER_SENT]) {
        const where = `${step.name}, ${refusal.how}, then Cancel`;
        // The payment changed, so its Receipt is read again (task T118).
        const old = step.command === "reversePayment" && refusal === CONFLICT;
        const page = await openPage(step);
        await pressButton(step.name);
        await page.press(refusal);
        page.hold();
        await close("Cancel");
        check(
          where,
          `${old ? "2" : "1"} read(s) of the Receipt`,
          `${String(page.reads())} read(s) of the Receipt`,
        );
        check(
          `${where}, the page`,
          old
            ? pageWith(RECEIPT, '"Loading…"', buttons("off", "off"))
            : pageWith(RECEIPT, null, buttons("on", "on")),
          pageNow(),
        );
        if (old) await page.settle(RECEIPT);
        await pressButton(step.name);
        check(
          `${where}, opened again`,
          windowWith(step, null, "on", "open"),
          windowNow(step),
        );
      }
      report(`${step.name}, the page after the window closes`);
    }

    // One reprint is saved. The next one gets no clear answer, so the page no longer says that the
    // reprint is recorded and that the copy can be printed now.
    const reprint = STEPS[0];
    const RECORDED = "Reprint recorded. Print the copy now.";
    const recordedNow = () =>
      `${document.body.textContent.includes(RECORDED) ? "with" : "without"} "${RECORDED}"`;
    const after =
      "Reprint, one saved, then a second one with no answer, then Cancel";
    const page = await openPage(reprint);
    await pressButton(reprint.name);
    page.hold();
    await page.press(SAVED);
    await page.settle(reprintedView);
    check("Reprint, one saved and read", `with "${RECORDED}"`, recordedNow());
    await pressButton(reprint.name);
    await page.press(NO_ANSWER);
    page.hold();
    await close("Cancel");
    const seesOld = (moment: string, says: string) => {
      check(
        `${after}, ${moment}`,
        pageWith(reprintedView, says, buttons("off", "off")),
        pageNow(),
      );
      check(
        `${after}, ${moment}, the old message`,
        `without "${RECORDED}"`,
        recordedNow(),
      );
    };
    seesOld("the read runs", '"Loading…"');
    await page.settle("fail");
    seesOld("the read fails", `"${reprint.notRead}" Retry on`);
    await pressButton("Retry");
    seesOld("the read fails, and Retry runs", '"Loading…"');
    report("Reprint, a second one after a saved one");
  });

  // Task T118: the Receipt with the Customer card beside it.
  const [REPRINT, REVERSE] = STEPS;
  const PHONE = "012 000 118";
  const READING = "Reading…";
  const NOT_READ_NOW = "Could not be read now.";

  /** What the server has: the Receipt, and the amounts of its Customer. */
  interface Server {
    view: ReceiptView;
    credit: number;
    owed: number;
    onTime: number;
  }
  const PAID: Server = { view: RECEIPT, credit: 1_000, owed: 4_000, onTime: 9 };
  /** The Credit is taken back, and what the money paid ($480.00) is owed again. */
  const REVERSED: Server = {
    view: reversedView,
    credit: 0,
    owed: 52_000,
    onTime: 8,
  };
  /** The payment no longer pays its last Invoice ($40.00). */
  const UNLINKED: Server = {
    view: { ...RECEIPT, left: 5_000, lines: RECEIPT.lines.slice(0, 2) },
    credit: 5_000,
    owed: 8_000,
    onTime: 9,
  };

  /** A read that waits for its end. */
  interface Waiting {
    answer: () => void;
    fail: () => void;
  }
  /** One read. It gets what the server had when it was asked for; a held one waits. */
  const oneRead = <T,>(value: T, held: boolean, waiting: Waiting[]) =>
    held
      ? new Promise<T>((resolve, reject) => {
          waiting.push({
            answer: () => {
              resolve(value);
            },
            fail: () => {
              reject(new Error("offline"));
            },
          });
        })
      : Promise.resolve(value);
  /** These reads end. */
  const finish = (reads: Waiting[], end: keyof Waiting) =>
    act(async () => {
      for (const one of reads.splice(0)) one[end]();
      await new Promise((done) => {
        setTimeout(done, 0);
      });
    });

  /** The Receipt page with the Customer card, on a server whose reads can be held. */
  const openBeside = async (server: Server, cardHeld = false) => {
    cleanup();
    let now = server;
    let answer = SAVED;
    const held = { receipt: false, card: cardHeld };
    const receipt: Waiting[] = [];
    const card: Waiting[] = [];
    const paymentsApi = {
      receipt: vi.fn<PaymentsApi["receipt"]>(() =>
        oneRead(now.view, held.receipt, receipt),
      ),
      reprint: vi.fn<PaymentsApi["reprint"]>(() => answer.give()),
      reversePayment: vi.fn<NonNullable<PaymentsApi["reversePayment"]>>(() =>
        answer.give(),
      ),
    };
    const get = vi.fn<CustomerApi["get"]>((id) =>
      oneRead(
        {
          customer_id: id,
          legal_name: "Lim Sophal",
          phone_number: PHONE,
          active: true,
        } as CustomerDetail,
        held.card,
        card,
      ),
    );
    const read = vi.fn<CustomerLedgerApi["read"]>(() =>
      oneRead(
        {
          section: "history",
          items: [],
          position: {
            credit_usd_cents: String(now.credit),
            total_owed_usd_cents: String(now.owed),
          },
        } as unknown as LedgerReply,
        held.card,
        card,
      ),
    );
    const customerPaidOnTime = vi.fn(() =>
      oneRead({ on_time: now.onTime, invoice_count: 11 }, held.card, card),
    );
    render(
      <ReceiptPage
        api={paymentsApi}
        data={DATA}
        language="en"
        mayReprint
        mayReverse
        namesFailed={false}
        onRetryNames={() => undefined}
        payerCard={{
          customerApi: { get },
          ledgerApi: { read },
          actorId: "actor-1",
          reports: { customerPaidOnTime },
          mayCustomers: true,
          mayInvoices: true,
        }}
        paymentId="p-1"
        propertyId="property-1"
      />,
    );
    await screen.findByRole("heading", { name: "Receipt RCP260045" });
    await finish([], "answer");
    return {
      held,
      /** The reads that wait now. */
      receipt,
      card,
      receiptReads: () =>
        `${String(paymentsApi.receipt.mock.calls.length)} read(s) of the Receipt`,
      cardReads: () => {
        const counts = [get, read, customerPaidOnTime].map(
          (one) => one.mock.calls.length,
        );
        return `${[...new Set(counts)].join(" or ")} read(s) of the card`;
      },
      reversals: paymentsApi.reversePayment.mock.calls,
      /** Presses the button in the window; `after`: what the server has from then on. */
      press: async (step: Step, next: Answer, after = now) => {
        answer = next;
        now = after;
        const dialog = screen.queryByRole("dialog");
        const reason = dialog?.querySelector("select");
        const more = dialog?.querySelector("textarea");
        if (reason && more && !reason.disabled) {
          fireEvent.change(reason, { target: { value: "reason_other" } });
          fireEvent.change(more, { target: { value: "Test detail" } });
        }
        await pressButton(step.name);
      },
    };
  };
  type Beside = Awaited<ReturnType<typeof openBeside>>;

  const leaveWindow = async (how: "Cancel" | "Escape") => {
    if (how === "Cancel") {
      await pressButton("Cancel");
      return;
    }
    fireEvent.keyDown(document, { key: "Escape" });
    await finish([], "answer");
  };

  const cardWords = (
    phone: string,
    onTime: string,
    credit: string,
    owed: string,
  ) =>
    new Set([phone, onTime, credit, owed]).size === 1
      ? `"${phone}" in each place`
      : `Phone "${phone}", Paid on time "${onTime}", Customer Credit "${credit}", Unpaid Invoices "${owed}"`;
  /** The Customer card with these amounts, or with the same words in each of its places. */
  const cardWith = (shows: Server | string) => {
    if (typeof shows === "string")
      return `"Lim Sophal", ${cardWords(shows, shows, shows, shows)}`;
    const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
    return `"Lim Sophal", ${cardWords(
      PHONE,
      `${String(shows.onTime)} of 11 Invoices`,
      dollars(shows.credit),
      dollars(shows.owed),
    )}`;
  };
  const cardNow = () => {
    const card = document.getElementById("h-rc-cust")?.closest("section");
    if (!card) return "no Customer card";
    const text = (element: Element | null | undefined) =>
      element?.textContent.trim() ?? "not there";
    const [phone, onTime, credit] = card.querySelectorAll("dd:not(.note)");
    return `"${text(card.querySelector(".ui-who-name"))}", ${cardWords(
      text(phone),
      text(onTime),
      text(credit),
      text(card.querySelector(".ui-well .line > b:last-child")),
    )}`;
  };
  const checkCard = (
    where: string,
    page: Beside,
    shows: Server | string,
    reads: number,
  ) => {
    check(
      where,
      `${cardWith(shows)}, ${String(reads)} read(s) of the card`,
      `${cardNow()}, ${page.cardReads()}`,
    );
  };

  /** Where the keyboard focus is; a browser drops it from a button that goes off. */
  const focusPlace = () => {
    const place = document.activeElement;
    if (
      place === null ||
      place === document.body ||
      (place instanceof HTMLButtonElement && place.disabled)
    )
      return "lost";
    if (place === document.querySelector("header.ui-pagehead + [tabindex]"))
      return "on the message area";
    return `on "${place.textContent.trim()}"`;
  };

  /** The Reprints card from top to bottom. */
  const reprintsNow = () =>
    [
      ...(document
        .getElementById("h-rr")
        ?.closest("section")
        ?.querySelectorAll("p, li") ?? []),
    ]
      .map((entry) =>
        entry.tagName === "LI" ? "a reprint" : `"${entry.textContent.trim()}"`,
      )
      .join(", ") || "nothing";

  /** As `report`, with the first three faults. */
  const reportFirst = (part: string) => {
    const more = faults.length - 3;
    if (more > 0) faults = [...faults.slice(0, 3), `and ${String(more)} more`];
    report(part);
  };

  it("TEST-FE-2979 (UX-42, UX-45) the Customer card beside the Receipt is read again each time the Receipt is, and shows no old amount meanwhile: after a saved reversal, after Retry, after Cancel or Escape of a press with no clear answer and after a saved reprint; it says when its own read fails, and an old answer that comes late changes nothing; after a refusal that changed nothing it is not read again", async () => {
    /** Where the focus is after Retry and after Cancel or Escape. */
    const places: string[] = [];
    /** A reversal that is saved, with the reads after it held. */
    const reverse = async (page: Beside) => {
      await pressButton(REVERSE.name);
      page.held.receipt = true;
      page.held.card = true;
      await page.press(REVERSE, SAVED, REVERSED);
    };

    // 1. What stays as it is: nothing changed, so nothing is read again.
    for (const step of STEPS) {
      const page = await openBeside(PAID);
      checkCard("the Receipt opens", page, PAID, 1);
      await pressButton(step.name);
      await page.press(step, NO_RIGHT);
      await leaveWindow("Cancel");
      checkCard(`${step.name}, a 403, then Cancel`, page, PAID, 1);
    }
    reportFirst("The Customer card when nothing changed");

    // 2. After a reversal.
    let where = "after a reversal";
    let page = await openBeside(PAID);
    await reverse(page);
    checkCard(`${where}, the reads run`, page, READING, 2);
    await finish(page.receipt, "answer");
    checkCard(`${where}, only the Receipt is read`, page, READING, 2);
    await finish(page.card, "answer");
    checkCard(`${where}, every read works`, page, REVERSED, 2);

    page = await openBeside(PAID);
    await reverse(page);
    await finish(page.receipt, "answer");
    await finish(page.card, "fail");
    checkCard(`${where}, the card's own read fails`, page, NOT_READ_NOW, 2);

    page = await openBeside(PAID);
    await reverse(page);
    await finish(page.card, "answer");
    await finish(page.receipt, "fail");
    where = "after a reversal, the Receipt's read fails";
    checkCard(where, page, REVERSED, 2);
    await pressButton("Retry");
    checkCard(`${where}, Retry runs`, page, READING, 3);
    places.push(focusPlace());
    await finish(page.receipt, "fail");
    await finish(page.card, "fail");
    checkCard(`${where}, Retry fails too`, page, NOT_READ_NOW, 3);
    await pressButton("Retry");
    checkCard(`${where}, Retry runs again`, page, READING, 4);
    await finish(page.receipt, "answer");
    await finish(page.card, "answer");
    checkCard(`${where}, then Retry works`, page, REVERSED, 4);
    reportFirst("The Customer card after a reversal");

    // 3. The first read of the card still runs when the reversal is saved.
    for (const end of ["answer", "fail"] as const)
      for (const late of [false, true]) {
        where = `after a reversal, the card's first read ${end === "fail" ? "fails" : "answers"} ${late ? "after" : "before"} the new one`;
        page = await openBeside(PAID, true);
        checkCard("the card's first read runs", page, READING, 1);
        const first = page.card.splice(0);
        await reverse(page);
        await finish(page.receipt, "answer");
        if (late) await finish(page.card, "answer");
        await finish(first, end);
        checkCard(where, page, late ? REVERSED : READING, 2);
        await finish(page.card, "answer");
        checkCard(`${where}, every read ended`, page, REVERSED, 2);
      }
    reportFirst("The Customer card and an old answer that comes late");

    // 4. After Cancel or Escape of a press with no clear answer.
    const cases: [step: Step, how: "Cancel" | "Escape", after: Server][] = [
      [REVERSE, "Cancel", REVERSED],
      [REVERSE, "Escape", PAID],
      [REPRINT, "Cancel", { ...PAID, view: reprintedView }],
    ];
    for (const [step, how, after] of cases) {
      where = `${step.name}, no answer, then ${how}`;
      page = await openBeside(PAID);
      await pressButton(step.name);
      await page.press(step, NO_ANSWER, after);
      page.held.receipt = true;
      page.held.card = true;
      await leaveWindow(how);
      checkCard(`${where}, the reads run`, page, READING, 2);
      places.push(focusPlace());
      await finish(page.card, "answer");
      await finish(page.receipt, "fail");
      checkCard(`${where}, the Receipt's read fails`, page, after, 2);
      await pressButton("Retry");
      checkCard(`${where}, Retry runs`, page, READING, 3);
      places.push(focusPlace());
      await finish(page.receipt, "answer");
      await finish(page.card, "answer");
      places.push(focusPlace());
      checkCard(`${where}, then Retry works`, page, after, 3);
    }
    reportFirst("The Customer card after a press with no clear answer");

    // 5. After a saved reprint; another person reversed the payment meanwhile.
    where = "after a reprint, and another person reversed the payment";
    page = await openBeside(PAID);
    await pressButton(REPRINT.name);
    page.held.receipt = true;
    page.held.card = true;
    await page.press(REPRINT, SAVED, {
      ...REVERSED,
      view: { ...reprintedView, status: "REVERSED", left: 0, lines: [] },
    });
    checkCard(`${where}, the reads run`, page, READING, 2);
    await finish(page.receipt, "answer");
    await finish(page.card, "answer");
    checkCard(`${where}, every read works`, page, REVERSED, 2);
    reportFirst("The Customer card after a reprint");

    // 6. The focus stays where it was before this change: a new card never takes it.
    check(
      "After Retry, and after Cancel or Escape, the focus",
      "on the message area",
      [...new Set(places)].join(" or "),
    );
    report("The focus while the Customer card is read again");
  });

  it("TEST-FE-2981 (UX-42, UX-45) Reverse payment refused as a conflict at its first press says that the payment changed and turns the button off; Cancel or Escape then reads the Receipt and the Customer card again, the Receipt stays with its three buttons off until a read works, a read that fails says so with Retry, the focus goes to the message, and the window opens empty with a new key; a payment that is in use, and every refusal that is not one with words of its own, keep their words, and Cancel after them reads nothing", async () => {
    const CHANGED_NOT_READ =
      "This payment changed meanwhile, and the Receipt could not be loaded again. This page may be old. Press Retry.";
    /** The Receipt on the page, what is said about its read, its buttons and its Reprints card. */
    const pageNow = () => {
      if (document.querySelector("article.doc") === null) return "no Receipt";
      const head = document.querySelector("header.ui-pagehead")?.textContent;
      const says = [
        ...[...document.querySelectorAll("p")]
          .filter((entry) => entry.textContent.trim() === "Loading…")
          .map(() => '"Loading…"'),
        ...[...document.querySelectorAll(".ui-notice")]
          .filter((entry) => entry.textContent.includes("could not be loaded"))
          .map(
            (entry) =>
              `"${entry.querySelector("p")?.textContent.trim() ?? ""}" ${buttonIn(entry, "Retry")}`,
          ),
      ].join(" and ");
      return `the Receipt ${head?.includes("Reversed") === true ? "Reversed" : "not Reversed"}, ${says === "" ? "no words about its read" : says}, ${["Reverse payment", "Reprint", "Print Receipt"].map((name) => buttonIn(document, name)).join(", ")}, under Reprints ${reprintsNow()}`;
    };
    const pageWith = (
      view: ReceiptView,
      says: string | null,
      ready: "on" | "off",
    ) => {
      const reversed = view.status === "REVERSED";
      return `the Receipt ${reversed ? "Reversed" : "not Reversed"}, ${says ?? "no words about its read"}, Reverse payment ${reversed ? "not there" : ready}, Reprint ${ready}, Print Receipt ${ready}, under Reprints "Not reprinted."`;
    };

    // 1. What stays as it is: the other refusals of a first press.
    const plain = windowWith(REVERSE, REVERSE.refused, "on", "open");
    const others: [refusal: Answer, wanted: string][] = [
      [
        BLOCKED,
        windowWith(
          REVERSE,
          "This payment also paid a Security Deposit, its Customer Credit was used, or it was refunded. Undo those first, then reverse the payment.",
          "not there",
          "not there",
        ),
      ],
      ...[
        error("a 400", 400, "BAD_REQUEST"),
        ...REFUSALS.filter(
          (refusal) => refusal !== CONFLICT && refusal !== NOT_FOUND,
        ),
        NEVER_SENT,
      ].map((refusal): [Answer, string] => [refusal, plain]),
    ];
    for (const [refusal, wanted] of others) {
      const where = `Reverse payment, ${refusal.how}`;
      const page = await openBeside(PAID);
      await pressButton(REVERSE.name);
      await page.press(REVERSE, refusal);
      check(where, wanted, windowNow(REVERSE));
      await leaveWindow("Cancel");
      check(
        `${where}, then Cancel`,
        `no window, ${pageWith(RECEIPT, null, "on")}, 1 read(s) of the Receipt`,
        `${windowNow(REVERSE)}, ${pageNow()}, ${page.receiptReads()}`,
      );
      checkCard(`${where}, then Cancel, the Customer card`, page, PAID, 1);
      check(
        `${where}, then Cancel, the focus`,
        'on "Reverse payment"',
        focusPlace(),
      );
    }
    reportFirst("Reverse payment, the refusals that keep their words");

    // 2. The payment changed: another person took one Invoice from it, or reversed it.
    const cases: [how: "Cancel" | "Escape", what: string, after: Server][] = [
      ["Cancel", "it pays one Invoice less", UNLINKED],
      ["Escape", "another person reversed it", REVERSED],
    ];
    for (const [how, what, after] of cases) {
      let where = `Reverse payment, a 409 (${what})`;
      const page = await openBeside(PAID);
      await pressButton(REVERSE.name);
      await page.press(REVERSE, CONFLICT, after);
      check(
        where,
        windowWith(REVERSE, PAYMENT_CHANGED, "off", "not there"),
        windowNow(REVERSE),
      );
      await page.press(REVERSE, CONFLICT);
      check(
        `${where}, pressed again`,
        "sent 1 time(s)",
        `sent ${String(page.reversals.length)} time(s)`,
      );

      page.held.receipt = true;
      page.held.card = true;
      await leaveWindow(how);
      where = `${where}, then ${how}`;
      const sees = (
        moment: string,
        wanted: string,
        card: Server | string,
        reads: number,
      ) => {
        check(
          `${where}, ${moment}`,
          `no window, ${wanted}, ${String(reads)} read(s) of the Receipt`,
          `${windowNow(REVERSE)}, ${pageNow()}, ${page.receiptReads()}`,
        );
        checkCard(`${where}, ${moment}, the Customer card`, page, card, reads);
        check(
          `${where}, ${moment}, the focus`,
          "on the message area",
          focusPlace(),
        );
      };
      const reading = pageWith(RECEIPT, '"Loading…"', "off");
      const failed = pageWith(RECEIPT, `"${CHANGED_NOT_READ}" Retry on`, "off");
      sees("the reads run", reading, READING, 2);
      // With no read there is nothing to wait for; the checks above name that fault.
      if (page.receipt.length === 0) continue;
      await finish(page.receipt, "fail");
      await finish(page.card, "fail");
      sees("the reads fail", failed, NOT_READ_NOW, 2);
      await pressButton("Retry");
      sees("the reads fail, and Retry runs", reading, READING, 3);
      await finish(page.receipt, "fail");
      await finish(page.card, "answer");
      sees("Retry fails too, but not for the card", failed, after, 3);
      await pressButton("Retry");
      await finish(page.receipt, "answer");
      await finish(page.card, "answer");
      sees("then Retry works", pageWith(after.view, null, "on"), after, 4);
      // A payment that is reversed has no Reverse payment button.
      if (after.view.status === "REVERSED") continue;

      await pressButton(REVERSE.name);
      check(
        `${where}, opened again`,
        `${windowWith(REVERSE, null, "on", "open")}, "" with ""`,
        `${windowNow(REVERSE)}, ${reasonNow()}`,
      );
      await page.press(REVERSE, NO_ANSWER);
      check(
        `${where}, opened again, and no answer`,
        windowWith(REVERSE, REVERSE.again, "on", "locked"),
        windowNow(REVERSE),
      );
      const keys = page.reversals.map((call) => call[2]);
      check(
        `${where}, opened again, what was sent`,
        "2 time(s), 2 key(s)",
        `${String(keys.length)} time(s), ${String(new Set(keys).size)} key(s)`,
      );
      await leaveWindow("Cancel");
      await finish(page.receipt, "fail");
      check(
        `${where}, opened again, no answer, then Cancel, and the read fails`,
        pageWith(after.view, `"${REVERSE.notRead}" Retry on`, "off"),
        pageNow(),
      );
    }
    reportFirst("Reverse payment, refused because the payment changed");
  });

  it("TEST-FE-2983 (UX-45) after Cancel or Escape of a Reprint with no clear answer the Reprints card says above its list that it is not known yet if the reprint was recorded, never that nothing was reprinted, until a read of the Receipt works; after a refusal, a saved reprint or a press of Reverse payment it says what it said", async () => {
    const NOT_KNOWN_YET = '"It is not known yet if the reprint was recorded."';
    const earlier = {
      at: "2026-10-20T03:00:00+00:00",
      by: "Test Staff",
      reason: "Customer asked for another copy",
    };
    for (const before of [[], [earlier]]) {
      const view: ReceiptView = {
        ...RECEIPT,
        reprints: before,
        reprintCount: before.length,
      };
      const recorded: ReceiptView = {
        ...RECEIPT,
        reprints: [...before, ...reprintedView.reprints],
        reprintCount: before.length + 1,
      };
      const listed = before.map(() => "a reprint");
      const plain = before.length === 0 ? '"Not reprinted."' : "a reprint";
      const which = `${String(before.length)} earlier reprint(s)`;
      const open = async (step: Step, presses: Answer[], after = view) => {
        const page = await openBeside({ ...PAID, view });
        await pressButton(step.name);
        page.held.receipt = true;
        for (const one of presses)
          await page.press(step, one, { ...PAID, view: after });
        return page;
      };

      // 1. What stays as it is.
      await open(REPRINT, [NO_RIGHT]);
      await leaveWindow("Cancel");
      check(`${which}, Reprint, a 403, then Cancel`, plain, reprintsNow());
      let page = await open(REPRINT, [SAVED], recorded);
      await finish(page.receipt, "fail");
      check(
        `${which}, a saved reprint, and the read fails`,
        ['"The newest reprint is not in this list yet."', ...listed].join(", "),
        reprintsNow(),
      );
      page = await open(REVERSE, [NO_ANSWER]);
      await leaveWindow("Cancel");
      let where = `${which}, Reverse payment, no answer, then Cancel`;
      check(`${where}, the read runs`, plain, reprintsNow());
      await finish(page.receipt, "fail");
      check(`${where}, the read fails`, plain, reprintsNow());
      reportFirst(`The Reprints card that stays as it is, ${which}`);

      // 2. A reprint that may be recorded.
      const unknown = [NOT_KNOWN_YET, ...listed].join(", ");
      const cases: [
        presses: Answer[],
        how: "Cancel" | "Escape",
        after: ReceiptView,
      ][] = [
        [[NO_ANSWER], "Cancel", recorded],
        [[NO_ANSWER, NO_RIGHT], "Escape", view],
      ];
      for (const [presses, how, after] of cases) {
        where = `${which}, Reprint, ${presses.map((one) => one.how).join(" and then ")}, then ${how}`;
        page = await open(REPRINT, presses, after);
        await leaveWindow(how);
        check(`${where}, the read runs`, unknown, reprintsNow());
        await finish(page.receipt, "fail");
        check(`${where}, the read fails`, unknown, reprintsNow());
        await pressButton("Retry");
        check(`${where}, Retry runs`, unknown, reprintsNow());
        await finish(page.receipt, "fail");
        check(`${where}, Retry fails too`, unknown, reprintsNow());
        await pressButton("Retry");
        await finish(page.receipt, "answer");
        check(
          `${where}, then Retry works`,
          after === recorded ? [...listed, "a reprint"].join(", ") : plain,
          reprintsNow(),
        );
      }
      reportFirst(`The Reprints card after a Reprint with no answer, ${which}`);
    }
  });

  it("TEST-FE-2989 (UX-42, UX-45) Reverse payment refused at its first press because the Final Settlement is closed or because the money was moved says why it cannot be reversed here and turns the button off; Cancel or Escape after it reads nothing and puts the focus back on Reverse payment, and the window opens empty with a new key; a conflict and every refusal after a press with no clear answer keep their words", async () => {
    const CLOSED = error(
      "a 409 that the Final Settlement is closed",
      409,
      "FINAL_SETTLEMENT_CLOSED",
    );
    const MOVED = error(
      "a 409 that the money was moved",
      409,
      "ALLOCATION_MOVED",
    );
    const open = async (...presses: Answer[]) => {
      const page = await openBeside(PAID);
      await pressButton(REVERSE.name);
      for (const one of presses) await page.press(REVERSE, one);
      return page;
    };

    // 1. What stays as it is.
    const notKnown = windowWith(REVERSE, REVERSE.notKnown, "off", "locked");
    const stays: [presses: Answer[], wanted: string][] = [
      [[CONFLICT], windowWith(REVERSE, PAYMENT_CHANGED, "off", "not there")],
      [[NO_RIGHT], windowWith(REVERSE, REVERSE.refused, "on", "open")],
      [[NO_ANSWER, CLOSED], notKnown],
      [[NO_ANSWER, MOVED], notKnown],
    ];
    for (const [presses, wanted] of stays) {
      await open(...presses);
      check(
        `Reverse payment, ${presses.map(({ how }) => how).join(" and then ")}`,
        wanted,
        windowNow(REVERSE),
      );
    }
    reportFirst("Reverse payment, the answers that keep their words");

    // 2. The two refusals that stay the same at each press.
    const refusals: [refusal: Answer, says: string][] = [
      [
        CLOSED,
        "The payment was not reversed. It is part of a closed Final Settlement, so it cannot be reversed here.",
      ],
      [
        MOVED,
        "The payment was not reversed. Some of its money was moved after it was received, so it cannot be reversed here.",
      ],
    ];
    for (const [refusal, says] of refusals) {
      for (const how of ["Cancel", "Escape"] as const) {
        let where = `Reverse payment, ${refusal.how}`;
        const page = await open(refusal);
        const refused = windowWith(REVERSE, says, "off", "not there");
        check(where, refused, windowNow(REVERSE));
        await page.press(REVERSE, refusal);
        check(
          `${where}, pressed again`,
          `${refused}, sent 1 time(s)`,
          `${windowNow(REVERSE)}, sent ${String(page.reversals.length)} time(s)`,
        );
        const sent = page.reversals.length;

        // Nothing changed, so the Receipt is not old and nothing is read.
        await leaveWindow(how);
        where = `${where}, then ${how}`;
        check(
          where,
          "no window, Reverse payment on, Reprint on, Print Receipt on, 1 read(s) of the Receipt",
          `${windowNow(REVERSE)}, ${["Reverse payment", "Reprint", "Print Receipt"].map((name) => buttonIn(document, name)).join(", ")}, ${page.receiptReads()}`,
        );
        checkCard(`${where}, the Customer card`, page, PAID, 1);
        check(`${where}, the focus`, 'on "Reverse payment"', focusPlace());

        await pressButton(REVERSE.name);
        check(
          `${where}, opened again`,
          `${windowWith(REVERSE, null, "on", "open")}, "" with ""`,
          `${windowNow(REVERSE)}, ${reasonNow()}`,
        );
        await page.press(REVERSE, refusal);
        const keys = page.reversals.map((call) => call[2]);
        check(
          `${where}, opened again and pressed`,
          `${refused}, with a new key`,
          `${windowNow(REVERSE)}, ${keys.length === sent + 1 && !keys.slice(0, sent).includes(keys[sent] ?? "") ? "with a new key" : "without a new key"}`,
        );
      }
      reportFirst(`Reverse payment, ${refusal.how}`);
    }
  });

  it("TEST-FE-2991 (UX-45, UI-017) after a reversal the Receipt names the amount of the payment and says what is owed again or taken back, by what the payment paid, and Paid for says that the payment pays nothing, while the Receipt is read again, when that read fails and after Retry; the words of an earlier reprint go; a payment that is not reversed and has no lines keeps its words", async () => {
    const REVERSED_NOTICE =
      "This payment was reversed. The Receipt stays with its number; the money pays nothing.";
    const NOT_READ =
      "This payment is reversed. Do not reverse it again. The Receipt could not be loaded again, so it cannot print yet.";
    const PAYS_NOTHING = '"This payment was reversed, so it pays nothing."';
    const OWED_AGAIN = "What it paid is owed again.";
    const TAKEN_BACK = "Its Customer Credit is taken back.";

    const textsOf = (entries: Iterable<Element>) =>
      [...entries].map((entry) => `"${entry.textContent.trim()}"`).join(", ") ||
      "nothing";
    /** The green messages of the page. */
    const messagesNow = () =>
      textsOf(document.querySelectorAll(".ui-notice.ok p"));
    /** The warnings of the page. */
    const warningsNow = () =>
      textsOf(document.querySelectorAll(".ui-notice.warn p"));
    const paidForNow = () =>
      textsOf(
        document
          .getElementById("h-mt")
          ?.closest("section")
          ?.querySelectorAll("p, .ui-apps > li") ?? [],
      );

    const invoiceLine = (number: string, amount: number) => ({
      kind: "INVOICE" as const,
      invoiceId: `inv-${number}`,
      invoiceNumber: number,
      category: "RENT",
      dueDate: "2026-10-05",
      depositType: null,
      amount,
    });
    const chargeLine = (amount: number) => ({
      ...invoiceLine("INV260007", amount),
      kind: "LATE_PAYMENT_CHARGE" as const,
      category: null,
    });
    const creditLine = (amount: number) => ({
      kind: "CREDIT" as const,
      invoiceId: null,
      invoiceNumber: null,
      category: null,
      dueDate: null,
      depositType: null,
      amount,
    });
    /** A payment in dollars; what its lines do not use is left over. */
    const paid = (
      usdCents: number,
      lines: ReceiptView["lines"],
    ): ReceiptView => ({
      ...RECEIPT,
      currency: "USD",
      receivedMinor: usdCents,
      usdCents,
      rate: null,
      lines,
      left: usdCents - lines.reduce((sum, line) => sum + line.amount, 0),
    });
    const reversedOf = (view: ReceiptView): ReceiptView => ({
      ...view,
      status: "REVERSED",
      left: 0,
      lines: [],
    });

    // 1. What stays as it is: a payment that is not reversed and pays nothing yet.
    await openBeside({ ...PAID, view: paid(12_300, []) });
    check(
      "a payment that is not matched yet",
      'messages nothing, warnings nothing, under Paid for "Not matched to an Invoice yet.", "Left over: $123.00. Ask the Customer: keep it as Credit, or refund it."',
      `messages ${messagesNow()}, warnings ${warningsNow()}, under Paid for ${paidForNow()}`,
    );
    reportFirst("Paid for, a payment that is not reversed");

    // 2. The message, by what the payment paid. No words name an amount of a line.
    const kinds: [what: string, view: ReceiptView, message: string][] = [
      [
        "that paid one Invoice",
        paid(40_100, [invoiceLine("INV260007", 40_100)]),
        `Payment of $401.00 reversed. ${OWED_AGAIN}`,
      ],
      [
        "that paid two Invoices and a late-payment charge, with money left over, in riel",
        RECEIPT,
        `Payment of $490.00 reversed. ${OWED_AGAIN}`,
      ],
      [
        "that paid only a late-payment charge",
        paid(4_200, [chargeLine(4_200)]),
        `Payment of $42.00 reversed. ${OWED_AGAIN}`,
      ],
      [
        "kept as Credit",
        paid(123_400, [creditLine(123_400)]),
        `Payment of $1,234.00 reversed. ${TAKEN_BACK}`,
      ],
      [
        "that paid an Invoice and was kept as Credit for the rest",
        paid(50_500, [invoiceLine("INV260007", 40_100), creditLine(10_400)]),
        `Payment of $505.00 reversed. ${OWED_AGAIN} ${TAKEN_BACK}`,
      ],
      ["that paid nothing yet", paid(6_700, []), "Payment of $67.00 reversed."],
    ];
    /** Each check of the page after a reversal: the message, the warnings and Paid for. */
    const sees = (where: string, message: string, readFailed: boolean) => {
      check(where, `"${message}"`, messagesNow());
      check(
        `${where}, the warnings`,
        [...(readFailed ? [NOT_READ] : []), REVERSED_NOTICE]
          .map((text) => `"${text}"`)
          .join(", "),
        warningsNow(),
      );
      check(`${where}, under Paid for`, PAYS_NOTHING, paidForNow());
    };
    for (const [what, view, message] of kinds) {
      const page = await openBeside({ ...PAID, view });
      await pressButton(REVERSE.name);
      await page.press(REVERSE, SAVED, {
        ...REVERSED,
        view: reversedOf(view),
      });
      sees(`after a reversal of a payment ${what}`, message, false);
    }
    report("The words after a reversal, by what the payment paid");

    // 3. A reprint was saved before it in the same visit. Its words go, and the Reprints card keeps
    // the reprint, or says that the newest one is not in it.
    const message = `Payment of $490.00 reversed. ${OWED_AGAIN}`;
    for (const reprintRead of [true, false]) {
      let where = `a reprint is saved and its read ${reprintRead ? "works" : "fails"}`;
      const page = await openBeside(PAID);
      await pressButton(REPRINT.name);
      page.held.receipt = true;
      await page.press(REPRINT, SAVED, { ...PAID, view: reprintedView });
      await finish(page.receipt, reprintRead ? "answer" : "fail");
      check(where, '"Reprint recorded. Print the copy now."', messagesNow());
      const listed = reprintRead
        ? "a reprint"
        : '"The newest reprint is not in this list yet."';
      await pressButton(REVERSE.name);
      await page.press(REVERSE, SAVED, {
        ...REVERSED,
        view: reversedOf(reprintedView),
      });
      where = `${where}, then a reversal`;
      const seesReprint = (moment: string, failed: boolean, list: string) => {
        sees(`${where}${moment}`, message, failed);
        check(`${where}${moment}, under Reprints`, list, reprintsNow());
      };
      seesReprint("", false, listed);
      await finish(page.receipt, "fail");
      seesReprint(", the read fails", true, listed);
      await pressButton("Retry");
      seesReprint(", Retry runs", false, listed);
      await finish(page.receipt, "answer");
      seesReprint(", then Retry works", false, "a reprint");
      reportFirst(where);
    }

    // 4. A payment that was reversed earlier, or whose reversal is found by the read after Cancel:
    // this visit saved no reversal that the app knows of, so there is no message.
    const earlier = (where: string) => {
      check(where, "nothing", messagesNow());
      check(`${where}, the warnings`, `"${REVERSED_NOTICE}"`, warningsNow());
      check(`${where}, under Paid for`, PAYS_NOTHING, paidForNow());
    };
    await openBeside(REVERSED);
    earlier("a payment that was reversed earlier");
    const page = await openBeside(PAID);
    await pressButton(REVERSE.name);
    await page.press(REVERSE, NO_ANSWER, REVERSED);
    await leaveWindow("Cancel");
    earlier("no clear answer, then Cancel, and the payment is reversed");
    reportFirst("A payment that is found reversed");

    // 5. The words stay the same while the Receipt is read again, when that read fails, and after.
    for (const [what, view, words] of kinds) {
      const after = { ...REVERSED, view: reversedOf(view) };
      for (const presses of [[SAVED], [NO_ANSWER, SAVED]]) {
        const where = `after a reversal of a payment ${what}${presses.length > 1 ? ", saved at the second press" : ""}`;
        const beside = await openBeside({ ...PAID, view });
        await pressButton(REVERSE.name);
        beside.held.receipt = true;
        for (const one of presses) await beside.press(REVERSE, one, after);
        sees(`${where}, the read runs`, words, false);
        await finish(beside.receipt, "fail");
        sees(`${where}, the read fails`, words, true);
        await pressButton("Retry");
        sees(`${where}, Retry runs`, words, false);
        await finish(beside.receipt, "answer");
        sees(`${where}, then Retry works`, words, false);
      }
    }
    reportFirst("The words after a reversal while the Receipt is read again");
  });

  // Task T128 part 2: Reverse payment, refused for good.
  const CREDIT_STAYS = error(
    "a 409 that Credit stays with its Customer",
    409,
    "PAYMENT_REVERSAL_CREDIT_STAYS",
  );
  const STAYS_SAYS =
    "The payment was not reversed. Some of its money became Customer Credit that must stay with its Customer, so it cannot be reversed here.";
  const NOT_FOUND_SAYS =
    "The payment was not reversed. The app could not find it, or your account has no right to reverse it.";

  /** Opens the page and the window of Reverse payment, and presses its button for each answer. */
  const openReverse = async (server: Server, ...presses: Answer[]) => {
    const page = await openBeside(server);
    await pressButton(REVERSE.name);
    for (const one of presses) await page.press(REVERSE, one);
    return page;
  };
  /** The message and the buttons of the window; TEST-FE-3001 checks what else it shows. */
  const wordsAndButtons = (shown: string) =>
    shown.replace(/, reason [a-z ]+$/, "");

  /** The words, the button that is off, and Cancel and Escape after a refusal for good. */
  const checkRefusedForGood = async (refusal: Answer, says: string) => {
    const refused = wordsAndButtons(
      windowWith(REVERSE, says, "off", "not there"),
    );
    for (const how of ["Cancel", "Escape"] as const) {
      let where = `Reverse payment, ${refusal.how}`;
      const page = await openReverse(PAID, refusal);
      check(where, refused, wordsAndButtons(windowNow(REVERSE)));
      await page.press(REVERSE, refusal);
      check(
        `${where}, pressed again`,
        `${refused}, sent 1 time(s)`,
        `${wordsAndButtons(windowNow(REVERSE))}, sent ${String(page.reversals.length)} time(s)`,
      );
      const sent = page.reversals.length;

      // Nothing changed, so the Receipt is not old and nothing is read.
      await leaveWindow(how);
      where = `${where}, then ${how}`;
      check(
        where,
        "no window, Reverse payment on, Reprint on, Print Receipt on, 1 read(s) of the Receipt",
        `${windowNow(REVERSE)}, ${["Reverse payment", "Reprint", "Print Receipt"].map((name) => buttonIn(document, name)).join(", ")}, ${page.receiptReads()}`,
      );
      checkCard(`${where}, the Customer card`, page, PAID, 1);
      check(`${where}, the focus`, 'on "Reverse payment"', focusPlace());

      await pressButton(REVERSE.name);
      check(
        `${where}, opened again`,
        `${windowWith(REVERSE, null, "on", "open")}, "" with ""`,
        `${windowNow(REVERSE)}, ${reasonNow()}`,
      );
      await page.press(REVERSE, refusal);
      const keys = page.reversals.map((call) => call[2]);
      check(
        `${where}, opened again and pressed`,
        `${refused}, with a new key`,
        `${wordsAndButtons(windowNow(REVERSE))}, ${keys.length === sent + 1 && !keys.slice(0, sent).includes(keys[sent] ?? "") ? "with a new key" : "without a new key"}`,
      );
    }
  };

  /** After a press with no clear answer this refusal proves nothing, and Cancel reads again. */
  const checkNotKnown = async (refusal: Answer) => {
    const where = `Reverse payment, no answer and then ${refusal.how}`;
    const page = await openReverse(PAID, NO_ANSWER, refusal);
    check(
      where,
      windowWith(REVERSE, REVERSE.notKnown, "off", "locked"),
      windowNow(REVERSE),
    );
    await leaveWindow("Cancel");
    check(
      `${where}, then Cancel`,
      "no window, 2 read(s) of the Receipt",
      `${windowNow(REVERSE)}, ${page.receiptReads()}`,
    );
  };

  it("TEST-FE-2997 (UX-42, UX-45) Reverse payment refused at its first press because Credit must stay with its Customer says so and turns the button off; Cancel or Escape after it reads nothing and puts the focus back on Reverse payment, and the window opens empty with a new key; a plain conflict still says that the payment changed, and after a press with no clear answer it is still not known", async () => {
    // 1. What stays as it is.
    await openReverse(PAID, CONFLICT);
    check(
      "Reverse payment, a 409",
      wordsAndButtons(windowWith(REVERSE, PAYMENT_CHANGED, "off", "not there")),
      wordsAndButtons(windowNow(REVERSE)),
    );
    await checkNotKnown(CREDIT_STAYS);
    reportFirst("Reverse payment, the answers that keep their words");

    // 2. The new refusal.
    await checkRefusedForGood(CREDIT_STAYS, STAYS_SAYS);
    reportFirst(`Reverse payment, ${CREDIT_STAYS.how}`);
  });

  it("TEST-FE-2999 (UX-42, UX-45) Reverse payment refused at its first press because the payment is not found says that the app could not find it or that the account has no right to reverse it, and turns the button off; Cancel or Escape after it reads nothing and puts the focus back on Reverse payment, and the window opens empty with a new key; every other plain refusal, and a Reprint that is not found, still say to try again, and after a press with no clear answer it is still not known", async () => {
    // 1. What stays as it is.
    for (const refusal of [
      error("a 400", 400, "BAD_REQUEST"),
      ...REFUSALS.filter((one) => one !== CONFLICT && one !== NOT_FOUND),
      REUSED_KEY,
      NEVER_SENT,
    ]) {
      await openReverse(PAID, refusal);
      check(
        `Reverse payment, ${refusal.how}`,
        windowWith(REVERSE, REVERSE.refused, "on", "open"),
        windowNow(REVERSE),
      );
    }
    const page = await openBeside(PAID);
    await pressButton(REPRINT.name);
    await page.press(REPRINT, NOT_FOUND);
    check(
      `Reprint, ${NOT_FOUND.how}`,
      windowWith(REPRINT, REPRINT.refused, "on", "open"),
      windowNow(REPRINT),
    );
    await checkNotKnown(NOT_FOUND);
    reportFirst("The answers that keep their words");

    // 2. The payment is not found.
    await checkRefusedForGood(NOT_FOUND, NOT_FOUND_SAYS);
    reportFirst(`Reverse payment, ${NOT_FOUND.how}`);
  });

  it("TEST-FE-3001 (UX-45) after a refusal for good the window of Reverse payment shows only its title, why the payment is not reversed, Cancel and the red button, which is off: no line of what a reversal would undo, no reason field and no words about the Receipt after it; opened again it shows them all; a payment that is in use keeps the lines, and after a refusal to try again, no clear answer or a refusal after one the lines and the reason stay", async () => {
    const line = (amount: number) => ({
      kind: "INVOICE" as const,
      invoiceId: "inv-7",
      invoiceNumber: "INV260007",
      category: "RENT",
      dueDate: "2026-10-05",
      depositType: null,
      amount,
    });
    const noInvoice = {
      invoiceId: null,
      invoiceNumber: null,
      category: null,
      dueDate: null,
    };
    const paid = (lines: ReceiptView["lines"]): Server => {
      const usdCents = lines.reduce((sum, one) => sum + one.amount, 0);
      return {
        ...PAID,
        view: {
          ...RECEIPT,
          currency: "USD",
          receivedMinor: usdCents,
          usdCents,
          rate: null,
          left: 0,
          lines,
        },
      };
    };
    /** It paid an Invoice and its late-payment charge, and the rest was kept as Credit. */
    const withCredit = paid([
      line(31_000),
      { ...line(2_500), kind: "LATE_PAYMENT_CHARGE", category: null },
      { ...noInvoice, kind: "CREDIT", depositType: null, amount: 9_500 },
    ]);
    const withDeposit = paid([
      line(31_000),
      {
        ...noInvoice,
        kind: "DEPOSIT",
        depositType: "SECURITY",
        amount: 45_000,
      },
    ]);

    const TITLE = '"Reverse payment RCP260045?"';
    const LINES = [
      '"INV260007: owed again"',
      '"$310.00"',
      '"INV260007: owed again"',
      '"$25.00"',
      '"Customer Credit taken back"',
      '"$95.00"',
      '"Payment reversed"',
      '"$430.00"',
    ];
    const reasonFields = (state: "open" | "locked") => [
      `the field "Reason" ${state}`,
      `the field "More detail" ${state}`,
      '"The Receipt keeps its number and is marked REVERSED. Record the right payment after this."',
    ];
    const CANCEL = 'the button "Cancel" on';
    const redButton = (state: "on" | "off") =>
      `the button "Reverse payment" ${state}`;

    /** Each thing in the window, from top to bottom. */
    const partsNow = () =>
      [
        ...(screen
          .queryByRole("dialog")
          ?.querySelectorAll("h2, dt, dd, label, p, button") ?? []),
      ].map((entry) => {
        if (entry instanceof HTMLLabelElement) {
          const field = document.getElementById(entry.htmlFor);
          return `the field "${entry.firstChild?.textContent ?? ""}" ${field?.hasAttribute("disabled") === true ? "locked" : "open"}`;
        }
        const text = `"${entry.textContent.trim()}"`;
        return entry instanceof HTMLButtonElement
          ? `the button ${text} ${entry.disabled ? "off" : "on"}`
          : text;
      });
    const checkParts = (where: string, wanted: string[]) => {
      const found = partsNow();
      const more = found.filter((one) => !wanted.includes(one));
      const gone = wanted.filter((one) => !found.includes(one));
      const only = `only ${wanted.join(", ")}`;
      const faulty = [
        ...(more.length > 0 ? [`also ${more.join(", ")}`] : []),
        ...(gone.length > 0 ? [`not ${gone.join(", ")}`] : []),
      ].join(", but ");
      check(
        where,
        only,
        found.join() === wanted.join()
          ? only
          : faulty || `another order: ${found.join(", ")}`,
      );
    };

    const refusals: [refusal: Answer, says: string][] = [
      [CONFLICT, PAYMENT_CHANGED],
      [
        error(
          "a 409 that the Final Settlement is closed",
          409,
          "FINAL_SETTLEMENT_CLOSED",
        ),
        "The payment was not reversed. It is part of a closed Final Settlement, so it cannot be reversed here.",
      ],
      [
        error("a 409 that the money was moved", 409, "ALLOCATION_MOVED"),
        "The payment was not reversed. Some of its money was moved after it was received, so it cannot be reversed here.",
      ],
      [CREDIT_STAYS, STAYS_SAYS],
      [NOT_FOUND, NOT_FOUND_SAYS],
    ];
    const opened = [
      TITLE,
      ...LINES,
      ...reasonFields("open"),
      CANCEL,
      redButton("on"),
    ];
    const withReason = (
      says: string,
      state: "open" | "locked",
      button: "on" | "off",
    ) => [
      TITLE,
      ...LINES,
      ...reasonFields(state),
      `"${says}"`,
      CANCEL,
      redButton(button),
    ];

    // 1. What stays as it is.
    const IN_USE =
      '"This payment also paid a Security Deposit, its Customer Credit was used, or it was refunded. Undo those first, then reverse the payment."';
    await openReverse(withCredit);
    checkParts("Reverse payment, opened", opened);
    await openReverse(withCredit, BLOCKED);
    checkParts(`Reverse payment, ${BLOCKED.how}`, [
      TITLE,
      ...LINES,
      IN_USE,
      CANCEL,
    ]);
    await openReverse(withDeposit);
    checkParts("Reverse payment of a payment that also paid a deposit", [
      TITLE,
      '"INV260007: owed again"',
      '"$310.00"',
      '"Deposits"',
      '"$450.00"',
      '"Payment reversed"',
      '"$760.00"',
      IN_USE,
      CANCEL,
    ]);
    await openReverse(withCredit, NO_RIGHT);
    checkParts(
      `Reverse payment, ${NO_RIGHT.how}`,
      withReason(REVERSE.refused, "open", "on"),
    );
    await openReverse(withCredit, NO_ANSWER);
    checkParts(
      "Reverse payment, no answer",
      withReason(REVERSE.again, "locked", "on"),
    );
    for (const refusal of [BLOCKED, ...refusals.map(([one]) => one)]) {
      await openReverse(withCredit, NO_ANSWER, refusal);
      checkParts(
        `Reverse payment, no answer and then ${refusal.how}`,
        withReason(REVERSE.notKnown, "locked", "off"),
      );
    }
    report("The window of Reverse payment that keeps its lines");

    // 2. Each refusal for good.
    for (const [refusal, says] of refusals) {
      const where = `Reverse payment, ${refusal.how}`;
      await openReverse(withCredit, refusal);
      checkParts(where, [TITLE, `"${says}"`, CANCEL, redButton("off")]);
      await leaveWindow("Cancel");
      await pressButton(REVERSE.name);
      checkParts(`${where}, then Cancel, opened again`, opened);
    }
    report("The window of Reverse payment after a refusal for good");
  });
});
