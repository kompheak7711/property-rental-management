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

import type { Building, BuildingApi } from "../buildingClient";
import type { CustomerApi, CustomerDetail } from "../customerClient";
import type { CustomerLedgerApi, LedgerReply } from "../customerLedgerClient";
import {
  InvoiceClientError,
  type InvoiceApi,
  type InvoiceCategory,
  type InvoiceResource,
  type InvoiceStatus,
} from "../invoiceClient";
import type { LeaseApi, LeaseResource } from "../leaseClient";
import {
  BUILDING_KEY,
  BuildingChoiceProvider,
  BuildingSwitch,
} from "../shell/buildingChoice";
import type { UnitApi } from "../unitClient";
import { editableItems } from "./CreateInvoice";
import type { InvoiceDocumentApi } from "./invoiceDocumentClient";
import { InvoicesPage } from "./InvoicesPage";
import { periodMonth } from "./invoicesData";

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

beforeEach(() => {
  window.location.hash = "#/invoices";
});

const TODAY = "2026-10-25";

const usd = (cents: number) => ({
  currency: "USD" as const,
  minor_units: cents,
});

function invoice(
  id: string,
  number: string,
  fields: {
    customer: string;
    lease: string | null;
    category?: InvoiceCategory;
    status?: InvoiceStatus;
    issued?: string;
    due?: string | null;
    total: number;
    paid?: number;
    adjusted?: number;
  },
): InvoiceResource {
  const status = fields.status ?? "UNPAID";
  const adjusted = fields.adjusted ?? fields.total;
  const paid = fields.paid ?? 0;
  const owed = status === "DRAFT" || status === "VOID" ? 0 : adjusted - paid;
  return {
    id,
    property_id: "property-1",
    customer_id: fields.customer,
    lease_id: fields.lease,
    invoice_number: number,
    category: fields.category ?? "RENT",
    status,
    invoice_date: fields.issued ?? "2026-09-25",
    due_date: fields.due === undefined ? "2026-10-05" : fields.due,
    billing_period: null,
    version: 1,
    original_total: usd(fields.total),
    adjusted_total: usd(adjusted),
    active_application_total: usd(paid),
    outstanding_balance: usd(owed),
    lines: [
      {
        id: `${id}-line`,
        sequence: 1,
        description:
          fields.category === "UTILITIES" ? "Electricity" : "Rent, October",
        category: fields.category ?? "RENT",
        original_amount: usd(fields.total),
        adjusted_amount: usd(adjusted),
        outstanding_balance: usd(owed),
        source: {},
        calculation_evidence: {},
        period: { start: "2026-10-01", end: "2026-10-31" },
      },
    ],
    adjustments:
      adjusted === fields.total
        ? []
        : [
            {
              reason: "Typed the wrong amount",
              occurred_at: "2026-09-26T03:00:00Z",
            },
          ],
    void_event:
      status === "VOID"
        ? { reason: "Billed twice", occurred_at: "2026-09-27T04:00:00Z" }
        : null,
    evidence: { issued_at: "2026-09-25T00:00:00Z" },
  };
}

function invoices(): InvoiceResource[] {
  return [
    invoice("inv-r1", "INV260001", {
      customer: "cust-sok",
      lease: "lease-101",
      total: 45000,
    }),
    invoice("inv-r2", "INV260002", {
      customer: "cust-chan",
      lease: "lease-201",
      status: "PARTIALLY_PAID",
      issued: "2026-10-25",
      due: "2026-11-05",
      total: 45000,
      paid: 20000,
    }),
    invoice("inv-u1", "INV260003", {
      customer: "cust-sok",
      lease: "lease-101",
      category: "UTILITIES",
      status: "PAID",
      issued: "2026-10-25",
      due: "2026-11-05",
      total: 3000,
      paid: 3000,
    }),
    invoice("inv-d1", "INV260004", {
      customer: "cust-sok",
      lease: null,
      category: "MISCELLANEOUS_CHARGES",
      status: "DRAFT",
      due: null,
      total: 1500,
    }),
    invoice("inv-v1", "INV260005", {
      customer: "cust-chan",
      lease: "lease-201",
      status: "VOID",
      total: 10000,
    }),
  ];
}

/** DL-103: a Draft made with Create Invoice, two typed items with one reason and approval. */
function typedDraft(version = 3): InvoiceResource {
  const item = (
    id: string,
    sequence: number,
    description: string,
    quantity: number,
    price: number,
  ) => ({
    id,
    sequence,
    description,
    category: "MISCELLANEOUS_CHARGES" as const,
    original_amount: usd(quantity * price),
    adjusted_amount: usd(quantity * price),
    outstanding_balance: usd(0),
    source: {
      type: "AUTHORIZED_NONRECURRING_OBLIGATION",
      id: `charge-${id}`,
    },
    calculation_evidence: {
      formula: "authorized_source_quantity_times_unit_price",
      quantity,
      unit_price_usd_cents: price,
      reason: "Lost key and broken lock",
      evidence_reference: "Signed form 12",
    },
    period: null,
  });
  return {
    ...invoice("inv-d2", "INV-20261025-0A1B2C3D4E5F", {
      customer: "cust-chan",
      lease: "lease-201",
      category: "MISCELLANEOUS_CHARGES",
      status: "DRAFT",
      due: null,
      total: 6999,
    }),
    version,
    lines: [
      item("key", 1, "Key copy", 2, 1500),
      item("lock", 2, "Door lock", 1, 3999),
    ],
  };
}

type PageApi = Pick<
  InvoiceApi,
  | "list"
  | "get"
  | "issue"
  | "createWithItems"
  | "createWithServices"
  | "replaceItems"
  | "adjust"
  | "void"
  | "deleteDraft"
>;

function invoiceApi(list = invoices()): PageApi {
  return {
    issue: vi.fn(),
    adjust: vi.fn(),
    void: vi.fn(),
    createWithItems: vi.fn(),
    createWithServices: vi.fn(),
    replaceItems: vi.fn(),
    deleteDraft: vi.fn(),
    list: vi.fn().mockResolvedValue({
      items: list,
      next_cursor: null,
      capabilities: ["invoices.read"],
    }),
    get: vi.fn((id: string) => {
      const found = list.find((item) => item.id === id);
      return found === undefined
        ? Promise.reject(new InvoiceClientError(404, "NOT_FOUND", false))
        : Promise.resolve(found);
    }),
  };
}

function lease(id: string, unit: string, customer: string, name: string) {
  return {
    lease_id: id,
    unit_number: unit,
    primary_tenant_id: customer,
    primary_tenant_name: name,
    status: "SIGNED",
    start_date: "2026-03-01",
  } as LeaseResource;
}

function leaseApi(): Pick<LeaseApi, "list"> {
  return {
    list: vi.fn().mockResolvedValue({
      items: [
        lease("lease-101", "U101", "cust-sok", "Sok Dara"),
        lease("lease-201", "U201", "cust-chan", "Chan Vanna"),
      ],
      next_cursor: null,
    }),
  };
}

function customerApi(): Pick<CustomerApi, "list"> {
  return {
    list: vi.fn().mockResolvedValue({
      items: [
        {
          customer_id: "cust-sok",
          legal_name: "Sok Dara",
          phone_number: "012 345 678",
          active: true,
          relationship_indicators: [],
        },
        {
          customer_id: "cust-chan",
          legal_name: "Chan Vanna",
          active: true,
          relationship_indicators: [],
        },
      ],
      next_cursor: null,
      can_manage: false,
    }),
  };
}

/**
 * U9 (DL-303): the Invoice page comes from the server, the same page the Tenant bot sends; the
 * screen shows it in a frame. The server's tests check what is on the page.
 */
function documentApi(
  page: (invoiceId: string) => Promise<string> = (invoiceId) =>
    Promise.resolve(
      `<!doctype html><title>${invoiceId}</title><p>The page of ${invoiceId}</p>`,
    ),
): InvoiceDocumentApi & { page: ReturnType<typeof vi.fn> } {
  return {
    page: vi.fn(page),
    pdfUrl: (invoiceId) => `/api/v1/invoices/${invoiceId}/document.pdf`,
  };
}

async function sheetFrame(): Promise<HTMLIFrameElement> {
  const frame = await screen.findByTitle(/^Invoice/);
  if (!(frame instanceof HTMLIFrameElement)) throw new Error("No Invoice page");
  return frame;
}

function show(
  options: {
    invoices?: PageApi;
    leases?: Pick<LeaseApi, "list">;
    customers?: Pick<CustomerApi, "list">;
    capabilities?: ReadonlySet<string> | null;
    document?: InvoiceDocumentApi;
  } = {},
) {
  const api = options.invoices ?? invoiceApi();
  render(
    <InvoicesPage
      active
      capabilities={options.capabilities ?? null}
      customerApi={options.customers ?? customerApi()}
      invoiceApi={api}
      invoiceDocumentApi={options.document ?? documentApi()}
      language="en"
      leaseApi={options.leases ?? leaseApi()}
      propertyId="property-1"
      today={TODAY}
    />,
  );
  return api;
}

async function printButton(): Promise<HTMLButtonElement> {
  const button = await screen.findByRole("button", { name: "Print Invoice" });
  if (!(button instanceof HTMLButtonElement)) throw new Error("No button");
  return button;
}

/** The element found, or the test stops. */
function box(node: Element | null): HTMLElement {
  if (!(node instanceof HTMLElement)) throw new Error("not found");
  return node;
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

function rows(): string[] {
  return screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => {
      // The phone line repeats the type, Due Date and amount; it is hidden on a wide screen.
      const copy = row.cloneNode(true) as HTMLElement;
      copy.querySelectorAll(".ui-phone").forEach((item) => {
        item.remove();
      });
      return copy.textContent;
    });
}

describe("Invoices page (V1-058 R5)", () => {
  it("TEST-FE-896 The list shows the four cards with their amounts, the add-up line and every Invoice with the Draft first, its Customer and Unit, Due Date, amount, balance and status", async () => {
    show();
    expect(await screen.findByRole("group", { name: "Month" })).toBeTruthy();
    const card = (name: RegExp) => screen.getByRole("button", { name });
    expect(card(/^Total Invoice amount: \$930\.00\.$/)).toBeTruthy();
    expect(card(/^Total unpaid: \$700\.00\./)).toBeTruthy();
    expect(card(/^Total overdue: \$450\.00\./)).toBeTruthy();
    expect(card(/^Total paid: \$230\.00\./)).toBeTruthy();
    expect(
      screen.getByText(
        "Paid $230.00 + unpaid $700.00 = $930.00. Overdue $450.00 is part of unpaid. 1 Draft is not counted until it is issued.",
      ),
    ).toBeTruthy();
    expect(rows()).toEqual([
      "DraftSok DaraU101Other chargesSet when issued$15.00—Draft",
      "INV260003Sok DaraU101Utilities05/11/2026$30.00$0.00Paid",
      "INV260002Chan VannaU201Rent05/11/2026$450.00$250.00Part paid",
      "INV260005Chan VannaU201Rent05/10/2026$100.00—Void",
      "INV260001Sok DaraU101Rent05/10/2026$450.00$450.00Overdue",
    ]);
    expect(screen.getByText("3 Invoices · 1 void, not counted")).toBeTruthy();
  });

  it("TEST-FE-897 A card filters the list until Show all; This month and Pick a month show the Invoices due in that month; the Type select keeps one type", async () => {
    show();
    fireEvent.click(
      await screen.findByRole("button", { name: /^Total overdue/ }),
    );
    expect(rows()).toEqual([
      "INV260001Sok DaraU101Rent05/10/2026$450.00$450.00Overdue",
    ]);
    expect(screen.getByText("Showing: Total overdue.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(rows()).toHaveLength(5);

    fireEvent.click(screen.getByRole("button", { name: "This month" }));
    expect(screen.getByRole("button", { name: "This month" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Drafts have no Due Date, so a month leaves them out.
    expect(rows().map((row) => row.slice(0, 9))).toEqual([
      "INV260005",
      "INV260001",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Choose month" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Month" }), {
      target: { value: "2026-11" },
    });
    expect(rows().map((row) => row.slice(0, 9))).toEqual([
      "INV260003",
      "INV260002",
    ]);
    fireEvent.change(screen.getByLabelText("Type"), {
      target: { value: "UTILITIES" },
    });
    expect(rows().map((row) => row.slice(0, 9))).toEqual(["INV260003"]);
    expect(
      screen.getByText("Paid $30.00 + unpaid $0.00 = $30.00."),
    ).toBeTruthy();
  });

  it("TEST-FE-898 An overdue Invoice page names the day it became overdue, counts the days past the Due Date, and lists what is billed, the Customer and the History", async () => {
    show();
    fireEvent.click(await screen.findByRole("link", { name: "INV260001" }));
    expect(
      await screen.findByRole("heading", { name: "INV260001" }),
    ).toBeTruthy();
    expect(window.location.hash).toBe("#/invoices/inv%3Ainv-r1");
    expect(screen.getByText("Rent · Sok Dara · U101")).toBeTruthy();
    expect(
      screen.getByText(
        "This Invoice is overdue. It became overdue on 06/10/2026, the day after its Due Date.",
      ),
    ).toBeTruthy();
    const status = screen
      .getByRole("heading", { name: "Invoice status" })
      .closest("section");
    if (status === null) throw new Error("No status card");
    expect(within(status).getByText("Days past the Due Date")).toBeTruthy();
    expect(within(status).getByText("20")).toBeTruthy();
    expect(within(status).getByText("Today (day +20)")).toBeTruthy();
    expect(within(status).getByText("Overdue now")).toBeTruthy();
    expect(within(status).getByText("$0.00 (0%)")).toBeTruthy();
    // U9 (DL-303): the Invoice page is the server's, in a frame where no script runs.
    const frame = await sheetFrame();
    expect(frame.getAttribute("title")).toBe("Invoice INV260001");
    expect(frame.getAttribute("srcdoc")).toContain("The page of inv-r1");
    expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
    expect(screen.getByText("Became overdue with $450.00 unpaid")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Open Customer" }).getAttribute("href"),
    ).toBe("#/customers/cust-sok");
    expect(
      screen.getByRole("link", { name: "Open Lease" }).getAttribute("href"),
    ).toBe("#/leases/lease-101");

    fireEvent.click(
      screen.getByRole("link", { name: "All Invoices for U101" }),
    );
    await waitFor(() => {
      expect(screen.getByText("Showing only Sok Dara")).toBeTruthy();
    });
    expect(rows().map((row) => row.slice(0, 9))).toEqual([
      "DraftSok ",
      "INV260003",
      "INV260001",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Show everyone" }));
    await waitFor(() => {
      expect(rows()).toHaveLength(5);
    });
  });

  it("TEST-FE-899 A part-paid Invoice counts the days until its Due Date; a Draft, a void and an adjusted Invoice say so; a missing Invoice is named", async () => {
    const list = invoices();
    list.push(
      invoice("inv-a1", "INV260006", {
        customer: "cust-chan",
        lease: "lease-201",
        issued: "2026-10-25",
        due: "2026-11-05",
        total: 45000,
        adjusted: 40000,
      }),
    );
    window.location.hash = "#/invoices/inv:inv-r2";
    show({ invoices: invoiceApi(list) });
    expect(await screen.findByText("Days until the Due Date")).toBeTruthy();
    expect(screen.getByText("11")).toBeTruthy();
    expect(screen.getByText("$200.00 (44%)")).toBeTruthy();
    const card = screen
      .getByRole("heading", { name: "Invoice status" })
      .closest("section");
    if (card === null) throw new Error("No status card");
    expect(within(card).getByText("Balance due")).toBeTruthy();
    // U9 (DL-303): the Invoice page (with what is paid taken off) is the server's.
    expect((await sheetFrame()).getAttribute("srcdoc")).toContain("inv-");
    cleanup();

    window.location.hash = "#/invoices/inv:inv-d1";
    show({ invoices: invoiceApi(list) });
    expect(
      await screen.findByText(
        "This is a Draft. It has no Due Date and is not owed until it is issued.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Draft" })).toBeTruthy();
    cleanup();

    window.location.hash = "#/invoices/inv:inv-v1";
    show({ invoices: invoiceApi(list) });
    expect(
      await screen.findByText(
        "This Invoice is void. Nobody owes it. It stays here with its history.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Voided: Billed twice")).toBeTruthy();
    cleanup();

    window.location.hash = "#/invoices/inv:inv-a1";
    show({ invoices: invoiceApi(list) });
    expect(await screen.findByText("Total after adjustments")).toBeTruthy();
    expect(screen.getByText("Was $450.00")).toBeTruthy();
    expect(screen.getByText("Adjusted: Typed the wrong amount")).toBeTruthy();
    cleanup();

    window.location.hash = "#/invoices/inv:nothing";
    show({ invoices: invoiceApi(list) });
    expect(
      await screen.findByText(
        "This Invoice was not found, or you may not see it.",
      ),
    ).toBeTruthy();
  });

  it("TEST-FE-900 A person who may not read Customers or Leases still sees the Invoices without names; a failed Invoice list offers Retry", async () => {
    const refused = { list: vi.fn().mockRejectedValue(new Error("403")) };
    show({
      customers: refused,
      leases: refused,
      capabilities: new Set(["invoices.read"]),
    });
    expect(await screen.findByRole("group", { name: "Month" })).toBeTruthy();
    expect(screen.getAllByText("Customer not shown")).toHaveLength(5);
    cleanup();

    const list = vi
      .fn()
      .mockRejectedValueOnce(new InvoiceClientError(null, "NETWORK", false))
      .mockResolvedValue({
        items: invoices(),
        next_cursor: null,
        capabilities: [],
      });
    show({ invoices: { ...invoiceApi(), list } });
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("group", { name: "Month" })).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("TEST-FE-901 An overpaid Invoice still adds up, an Invoice due today is not overdue, the list reads every page, a month still names the Drafts left out, and voids are not counted", async () => {
    const first = [
      invoice("inv-x1", "INV260010", {
        customer: "cust-sok",
        lease: "lease-101",
        status: "PAID",
        due: TODAY,
        total: 10000,
        paid: 12000,
      }),
      invoice("inv-x2", "INV260011", {
        customer: "cust-chan",
        lease: "lease-201",
        due: TODAY,
        total: 5000,
      }),
    ];
    const second = invoices();
    const list = vi
      .fn()
      .mockResolvedValueOnce({
        items: first,
        next_cursor: "page-2",
        capabilities: [],
      })
      .mockResolvedValueOnce({
        items: second,
        next_cursor: null,
        capabilities: [],
      });
    show({ invoices: { ...invoiceApi(), list } });
    expect(await screen.findByRole("group", { name: "Month" })).toBeTruthy();
    expect(list).toHaveBeenLastCalledWith("property-1", { cursor: "page-2" });
    // Overpaid counts as its total; due today is not overdue yet.
    expect(
      screen.getByText(
        "Paid $330.00 + unpaid $750.00 = $1,080.00. Overdue $450.00 is part of unpaid. 1 Draft is not counted until it is issued.",
      ),
    ).toBeTruthy();
    expect(rows().find((row) => row.startsWith("INV260011"))).toContain(
      "Not paid",
    );
    expect(screen.getByText("5 Invoices · 1 void, not counted")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "This month" }));
    expect(rows().map((row) => row.slice(0, 9))).toEqual([
      "INV260011",
      "INV260010",
      "INV260005",
      "INV260001",
    ]);
    expect(
      screen.getByText(/1 Draft is not counted until it is issued\.$/),
    ).toBeTruthy();
  });

  it("TEST-FE-902 Last month in January is December; an Invoice of another Property is not shown on its page", async () => {
    expect(periodMonth("last", "2027-01-10", "")).toBe("2026-12");
    expect(periodMonth("month", "2027-01-10", "")).toBe("2027-01");
    expect(periodMonth("pick", "2027-01-10", "2026-08")).toBe("2026-08");
    expect(periodMonth("all", "2027-01-10", "")).toBeNull();
    const other = invoice("inv-o1", "INV270001", {
      customer: "cust-sok",
      lease: null,
      total: 1000,
    });
    other.property_id = "property-2";
    window.location.hash = "#/invoices/inv:inv-o1";
    show({ invoices: invoiceApi([other]) });
    expect(
      await screen.findByText(
        "This Invoice was not found, or you may not see it.",
      ),
    ).toBeTruthy();
  });

  it("TEST-FE-903 Print Invoice opens the PDF of the server's page in a new tab; a Draft and a Void Invoice show the server's page too (U9, DL-303)", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    window.location.hash = "#/invoices/inv:inv-r1";
    show();
    await sheetFrame();
    fireEvent.click(await printButton());
    expect(open).toHaveBeenCalledWith(
      "/api/v1/invoices/inv-r1/document.pdf",
      "_blank",
      "noopener",
    );
    open.mockRestore();
    cleanup();
    for (const id of ["inv-d1", "inv-v1"]) {
      window.location.hash = `#/invoices/inv:${id}`;
      const pages = documentApi();
      show({ document: pages });
      expect((await sheetFrame()).getAttribute("srcdoc")).toContain(
        `The page of ${id}`,
      );
      expect(pages.page).toHaveBeenCalledWith(id);
      cleanup();
    }
  });

  it("TEST-FE-2559 U9: while the Invoice page loads, a note says so; Print Invoice does not wait for it", async () => {
    window.location.hash = "#/invoices/inv:inv-r1";
    show({ document: documentApi(() => new Promise<string>(() => undefined)) });
    expect(await screen.findByText("Loading the Invoice…")).toBeTruthy();
    expect(screen.queryByTitle(/^Invoice/)).toBeNull();
    expect((await printButton()).disabled).toBe(false);
  });

  it("TEST-FE-2560 U9: when the Invoice page cannot load, an alert says so and Reload reads it again", async () => {
    const pages = documentApi();
    pages.page
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue("<p>The page of inv-r1</p>");
    window.location.hash = "#/invoices/inv:inv-r1";
    show({ document: pages });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The Invoice could not load.");
    expect(screen.queryByTitle(/^Invoice/)).toBeNull();
    fireEvent.click(within(alert).getByRole("button", { name: "Reload" }));
    expect((await sheetFrame()).getAttribute("srcdoc")).toBe(
      "<p>The page of inv-r1</p>",
    );
    expect(pages.page).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("TEST-FE-904 V1.1 part 6: New Quotation replaced Create Invoice: the list links to it for a person who may make Quotations, and an old Create Invoice address opens it", async () => {
    show({ capabilities: new Set(["invoices.read", "quotations.make"]) });
    expect(
      (await screen.findByRole("link", { name: "New Quotation" })).getAttribute(
        "href",
      ),
    ).toBe("#/quotations/new");
    expect(screen.queryByRole("link", { name: "Create Invoice" })).toBeNull();
    cleanup();

    show({ capabilities: new Set(["invoices.read", "invoices.create"]) });
    expect(await screen.findByRole("group", { name: "Month" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "New Quotation" })).toBeNull();
    cleanup();

    window.location.hash = "#/invoices/new";
    show({ capabilities: new Set(["invoices.read", "quotations.make"]) });
    await waitFor(() => {
      expect(window.location.hash).toBe("#/quotations/new");
    });
  });

  it("TEST-FE-1065 Edit items starts from the Draft's items, asks no reason for the change (D6), keeps the charge of an item that stays the same, reads the Draft again after a change meanwhile, and makes every item new when the reason changes", async () => {
    const api = invoiceApi([...invoices(), typedDraft()]);
    api.get = vi
      .fn()
      .mockResolvedValueOnce(typedDraft(3))
      .mockResolvedValue(typedDraft(4));
    const replace = vi
      .fn()
      .mockRejectedValueOnce(
        new InvoiceClientError(412, "PRECONDITION_FAILED", false, 4),
      )
      .mockResolvedValue({ ...typedDraft(5), original_total: usd(10_998) });
    api.replaceItems = replace;
    window.location.hash = "#/invoices/edit:inv-d2";
    show({ invoices: api, capabilities: new Set(["invoices.create"]) });
    expect(
      await screen.findByRole("heading", { name: "Edit items" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Damage" })).toBeNull();
    expect(screen.getByLabelText<HTMLSelectElement>(/^Customer/).value).toBe(
      "cust-chan",
    );
    const value = (label: string) =>
      screen.getByLabelText<HTMLInputElement>(label).value;
    expect(
      [1, 2].map((number) =>
        ["What is charged", "Quantity", "Unit price"].map((box) =>
          value(`${box}, Item ${String(number)}`),
        ),
      ),
    ).toEqual([
      ["Key copy", "2", "15.00"],
      ["Door lock", "1", "39.99"],
    ]);
    expect(
      screen.getByLabelText<HTMLInputElement>(/^ReasonRequired/).value,
    ).toBe("Lost key and broken lock");
    expect(
      screen.getByLabelText<HTMLInputElement>(/^What approves it/).value,
    ).toBe("Signed form 12");
    expect(screen.getByText("$69.99", { selector: "b" })).toBeTruthy();

    const change = () => {
      fireEvent.change(screen.getByLabelText("Quantity, Item 2"), {
        target: { value: "2" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Add item" }));
      fireEvent.change(screen.getByLabelText("What is charged, Item 3"), {
        target: { value: "Light bulb" },
      });
      fireEvent.change(screen.getByLabelText("Quantity, Item 3"), {
        target: { value: "4" },
      });
      fireEvent.change(screen.getByLabelText("Unit price, Item 3"), {
        target: { value: "2.50" },
      });
    };
    change();
    // D6 (DL-239): a Draft is changed with no reason asked.
    expect(screen.queryByLabelText(/^Reason for the change/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    let dialog = await screen.findByRole("dialog", {
      name: "Save these changes?",
    });
    expect(
      within(dialog)
        .getAllByRole("row")
        .map((row) => row.textContent),
    ).toEqual([
      "What is chargedQuantityUnit priceAmount",
      "Key copy2$15.00$30.00",
      "Door lock2$39.99$79.98",
      "Light bulb4$2.50$10.00",
      "Total$119.98",
    ]);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );
    expect(
      await screen.findByText(
        "This Invoice changed meanwhile. It is shown again as it is now; check it and try again.",
      ),
    ).toBeTruthy();
    const [kept] = replace.mock.calls as [
      string,
      {
        change_reason?: string;
        items: { charge_id: string; quantity: number }[];
      },
      number,
      string,
    ][];
    expect(kept?.[0]).toBe("inv-d2");
    expect(kept?.[2]).toBe(3);
    expect(kept?.[1].change_reason).toBeUndefined();
    // The key copy stays as it was, so it keeps its charge; the changed lock and the new bulbs
    // are new charges.
    expect(kept?.[1].items.map((item) => item.charge_id)).toEqual([
      "charge-key",
      expect.not.stringMatching(/^charge-/) as string,
      expect.not.stringMatching(/^charge-/) as string,
    ]);
    expect(value("Quantity, Item 2")).toBe("1");
    expect(screen.queryByLabelText("What is charged, Item 3")).toBeNull();

    change();
    fireEvent.change(screen.getByLabelText(/^ReasonRequired/), {
      target: { value: "Lost key, broken lock and bulbs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    dialog = await screen.findByRole("dialog", { name: "Save these changes?" });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );
    expect(await screen.findByText("Draft Invoice changed")).toBeTruthy();
    expect(
      screen.getByText(
        "The Draft for Chan Vanna, U201 now has 3 item(s), $119.98 in all. A Manager checks it and issues it.",
      ),
    ).toBeTruthy();
    const latest = replace.mock.calls[1] as [
      string,
      {
        customer_id: string;
        lease_id: string | null;
        reason: string;
        items: { charge_id: string }[];
      },
      number,
      string,
    ];
    expect(latest[2]).toBe(4);
    expect(latest[1]).toMatchObject({
      customer_id: "cust-chan",
      lease_id: "lease-201",
      reason: "Lost key, broken lock and bulbs",
    });
    // A new reason is for every item, so every item is a new charge.
    expect(
      latest[1].items.filter((item) => item.charge_id.startsWith("charge-")),
    ).toEqual([]);
    expect(latest[3]).not.toBe(kept?.[3]);
  });

  it("TEST-FE-1066 Edit items shows only on a Draft made with Create Invoice and needs invoices.create; another Invoice cannot be edited", async () => {
    window.location.hash = "#/invoices/inv:inv-d2";
    show({
      invoices: invoiceApi([...invoices(), typedDraft()]),
      capabilities: new Set(["invoices.create", "invoices.issue"]),
    });
    expect(
      (await screen.findByRole("link", { name: "Edit items" })).getAttribute(
        "href",
      ),
    ).toBe("#/invoices/edit%3Ainv-d2");
    cleanup();

    window.location.hash = "#/invoices/inv:inv-d2";
    show({
      invoices: invoiceApi([...invoices(), typedDraft()]),
      capabilities: new Set(["invoices.issue"]),
    });
    await sheetFrame();
    expect(screen.queryByRole("link", { name: "Edit items" })).toBeNull();
    cleanup();

    // A Draft from one charge without a quantity (made before DL-103) is not edited here.
    window.location.hash = "#/invoices/inv:inv-d1";
    show({ capabilities: new Set(["invoices.create", "invoices.issue"]) });
    expect(
      await screen.findByRole("button", { name: "Issue Invoice" }),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Edit items" })).toBeNull();
    cleanup();

    window.location.hash = "#/invoices/edit:inv-r1";
    show({ capabilities: new Set(["invoices.create"]) });
    expect(
      await screen.findByText(
        "Only a Draft made with Create Invoice can be edited here. An issued Invoice is changed with Adjust or Void.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  it("TEST-FE-1130 A Draft made from Regular services cannot use Edit items, because its prices come from Settings", () => {
    const typed = typedDraft();
    expect(editableItems(typed)).not.toBeNull();
    const services = {
      ...typed,
      lines: typed.lines.map((line) => ({
        ...line,
        calculation_evidence: {
          ...line.calculation_evidence,
          reason: "Regular services from Settings",
          evidence_reference: "Settings > Regular services price",
        },
      })),
    };
    expect(editableItems(services)).toBeNull();
  });

  it("TEST-FE-2279 D6: Delete Draft shows on a Draft for a person who may make Invoices, asks no reason, deletes with the version and goes back to the list; a Draft another record uses offers Void instead", async () => {
    const list = invoices();
    const draft = list.find((item) => item.id === "inv-d1");
    if (draft === undefined) throw new Error("No Draft");
    const api = invoiceApi(list);
    const remove = vi
      .fn()
      .mockRejectedValueOnce(new InvoiceClientError(422, "INVALID", false))
      .mockResolvedValue(undefined);
    api.deleteDraft = remove;
    window.location.hash = "#/invoices/inv:inv-d1";
    show({
      invoices: api,
      capabilities: new Set(["invoices.create", "invoices.void"]),
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete Draft" }),
    );
    let dialog = await screen.findByRole("dialog", {
      name: "Delete this Draft?",
    });
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete Draft" }),
    );
    expect(
      await within(dialog).findByText(
        "This Draft is used by another record, or the app made it by itself, so it cannot be deleted. Make it Void instead.",
      ),
    ).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Void instead" }),
    );
    expect(await screen.findByRole("dialog", { name: /^Void / })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Delete Draft" }));
    dialog = await screen.findByRole("dialog", { name: "Delete this Draft?" });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete Draft" }),
    );
    await waitFor(() => {
      expect(window.location.hash).toBe("#/invoices");
    });
    const [, second] = remove.mock.calls as [
      [string, number, string],
      [string, number, string],
    ];
    expect(second[0]).toBe("inv-d1");
    expect(second[1]).toBe(draft.version);
    expect(second[2]).not.toBe("");
    cleanup();

    // Not on an issued Invoice, and not for a person who may not make Invoices.
    window.location.hash = "#/invoices/inv:inv-r1";
    show({ capabilities: new Set(["invoices.create", "invoices.void"]) });
    expect(await screen.findByRole("button", { name: "Void" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete Draft" })).toBeNull();
    cleanup();
    window.location.hash = "#/invoices/inv:inv-d1";
    show({ capabilities: new Set(["invoices.issue"]) });
    expect(
      await screen.findByRole("button", { name: "Issue Invoice" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete Draft" })).toBeNull();
  });

  it("TEST-FE-905 Issue Invoice gives a Draft its number with the Settings Due Date, or another date with a reason; a change meanwhile reads the Invoice again; it needs invoices.issue", async () => {
    const list = invoices();
    const draft = list[3];
    if (draft === undefined) throw new Error("No Draft");
    const issued: InvoiceResource = {
      ...draft,
      status: "UNPAID",
      invoice_number: "INV260004",
      invoice_date: TODAY,
      due_date: "2026-11-01",
      outstanding_balance: draft.adjusted_total,
      version: 2,
    };
    const api = invoiceApi(list);
    const issue = vi
      .fn()
      .mockRejectedValueOnce(new InvoiceClientError(409, "CONFLICT", false))
      .mockResolvedValue(issued);
    api.issue = issue;
    window.location.hash = "#/invoices/inv:inv-d1";
    show({ invoices: api, capabilities: new Set(["invoices.issue"]) });
    fireEvent.click(
      await screen.findByRole("button", { name: "Issue Invoice" }),
    );
    let dialog = screen.getByRole("dialog", { name: "Issue this Invoice?" });
    expect(
      within(dialog).getByText(
        "It gets its Invoice number now, and Sok Dara owes $15.00. An issued Invoice cannot be changed, only adjusted or voided.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByLabelText("Choose another Due Date"));
    fireEvent.change(within(dialog).getByLabelText("Due Date"), {
      target: { value: "2026-10-20" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Issue Invoice" }),
    );
    expect(
      within(dialog).getByText("Choose a Due Date from today on."),
    ).toBeTruthy();
    expect(
      within(dialog).getByText("Write why the Invoice has this Due Date."),
    ).toBeTruthy();
    expect(issue).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Due Date"), {
      target: { value: "2026-11-01" },
    });
    fireEvent.change(within(dialog).getByLabelText("Why this date"), {
      target: { value: "Customer is paid on the 1st" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Issue Invoice" }),
    );
    expect(
      await screen.findByText(
        "This Invoice changed meanwhile. It is shown again as it is now; check it and try again.",
      ),
    ).toBeTruthy();
    expect(issue).toHaveBeenLastCalledWith("inv-d1", 1, expect.any(String), {
      due_date: "2026-11-01",
      due_date_reason: "Customer is paid on the 1st",
    });

    fireEvent.click(screen.getByRole("button", { name: "Issue Invoice" }));
    dialog = screen.getByRole("dialog", { name: "Issue this Invoice?" });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Issue Invoice" }),
    );
    expect(
      await screen.findByText("Issued as INV260004. Due on 01/11/2026."),
    ).toBeTruthy();
    expect(issue).toHaveBeenLastCalledWith(
      "inv-d1",
      1,
      expect.any(String),
      undefined,
    );
    expect(screen.getByRole("heading", { name: "INV260004" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Issue Invoice" })).toBeNull();
    cleanup();

    show({
      invoices: invoiceApi(list),
      capabilities: new Set(["invoices.read"]),
    });
    expect(await screen.findByRole("heading", { name: "Draft" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Issue Invoice" })).toBeNull();
  });

  it("TEST-FE-906 Adjust lowers or raises one line with a reason and what approves it, shows the new amount, saves once after no answer, and names a fully paid line", async () => {
    const list = invoices();
    const partPaid = list[1];
    if (partPaid === undefined) throw new Error("No Invoice");
    const adjusted: InvoiceResource = {
      ...partPaid,
      adjusted_total: usd(40000),
      outstanding_balance: usd(20000),
      version: 2,
      adjustments: [
        { reason: "Agreed discount", occurred_at: "2026-10-25T03:00:00Z" },
      ],
    };
    const api = invoiceApi(list);
    const adjust = vi
      .fn()
      .mockRejectedValueOnce(new InvoiceClientError(null, "NETWORK", true))
      .mockRejectedValueOnce(
        new InvoiceClientError(409, "INVOICE_LINE_FULLY_PAID", false),
      )
      .mockResolvedValue(adjusted);
    api.adjust = adjust;
    window.location.hash = "#/invoices/inv:inv-r2";
    show({ invoices: api, capabilities: new Set(["invoices.adjust"]) });
    fireEvent.click(await screen.findByRole("button", { name: "Adjust" }));
    const dialog = screen.getByRole("dialog", { name: "Adjust INV260002" });
    fireEvent.change(within(dialog).getByLabelText("Amount"), {
      target: { value: "500" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save Adjustment" }),
    );
    expect(
      within(dialog).getByText("Choose Lower the amount or Raise the amount."),
    ).toBeTruthy();
    expect(within(dialog).getByText("Write the reason.")).toBeTruthy();
    expect(
      within(dialog).getByText("Write what approves this Adjustment."),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByLabelText("Lower the amount"));
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save Adjustment" }),
    );
    expect(
      within(dialog).getByText(
        "Enter an amount up to $450.00, what the line is now.",
      ),
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Amount"), {
      target: { value: "50" },
    });
    expect(
      within(dialog).getByText("Rent, October goes from $450.00 to $400.00."),
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Agreed discount" },
    });
    fireEvent.change(within(dialog).getByLabelText("What approves it"), {
      target: { value: "Owner message 25/10/2026" },
    });
    expect(adjust).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save Adjustment" }),
    );
    expect(
      await within(dialog).findByText(
        "We could not tell if this was saved. Press the button again: it is saved only once.",
      ),
    ).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save Adjustment" }),
    );
    expect(
      await within(dialog).findByText(
        "This line is paid in full, so it cannot be raised. Bill the missed amount on a new Invoice. The new Invoice keeps the type of this Invoice.",
      ),
    ).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save Adjustment" }),
    );
    expect(await screen.findByText("Adjustment saved.")).toBeTruthy();
    const calls = adjust.mock.calls as unknown[][];
    expect(calls[0]).toEqual(calls[2]);
    expect(calls[0]).toEqual([
      "inv-r2",
      {
        invoice_line_id: "inv-r2-line",
        adjustment_type: "CREDIT",
        amount: { currency: "USD", minor_units: 5000 },
        source_reference: "Owner message 25/10/2026",
        reason: "Agreed discount",
      },
      1,
      expect.any(String),
    ]);
    expect(screen.getByText("Total after adjustments")).toBeTruthy();
    expect(screen.getByText("Adjusted: Agreed discount")).toBeTruthy();
  });

  it("TEST-FE-907 Void ends what is owed with a reason; a paid Invoice cannot be voided; a change meanwhile reads it again; Adjust and Void show only on an issued Invoice, and are disabled with Manager only beside them without their rights", async () => {
    const list = invoices();
    const unpaid = list[0];
    if (unpaid === undefined) throw new Error("No Invoice");
    const voided: InvoiceResource = {
      ...unpaid,
      status: "VOID",
      outstanding_balance: usd(0),
      version: 2,
      void_event: {
        reason: "Billed the wrong Customer",
        occurred_at: "2026-10-25T03:00:00Z",
      },
    };
    const api = invoiceApi(list);
    const cancel = vi
      .fn()
      .mockRejectedValueOnce(
        new InvoiceClientError(412, "PRECONDITION_FAILED", false),
      )
      .mockResolvedValue(voided);
    api.void = cancel;
    const rights = new Set(["invoices.adjust", "invoices.void"]);
    window.location.hash = "#/invoices/inv:inv-r1";
    show({ invoices: api, capabilities: rights });
    fireEvent.click(await screen.findByRole("button", { name: "Void" }));
    let dialog = screen.getByRole("dialog", { name: "Void INV260001?" });
    expect(
      within(dialog).getByText(
        "Nobody owes this Invoice after this; $450.00 stops being owed. It stays in the list and its History, marked Void. This cannot be undone.",
      ),
    ).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Void Invoice" }),
    );
    expect(
      within(dialog).getByText("Write why this Invoice is voided."),
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Billed the wrong Customer" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Void Invoice" }),
    );
    expect(
      await screen.findByText(
        "This Invoice changed meanwhile. It is shown again as it is now; check it and try again.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Void" }));
    dialog = screen.getByRole("dialog", { name: "Void INV260001?" });
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Billed the wrong Customer" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Void Invoice" }),
    );
    expect(await screen.findByText("The Invoice is void.")).toBeTruthy();
    expect(cancel).toHaveBeenLastCalledWith(
      "inv-r1",
      "Billed the wrong Customer",
      1,
      expect.any(String),
    );
    expect(screen.getByText("Voided: Billed the wrong Customer")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Void" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Adjust" })).toBeNull();
    cleanup();

    window.location.hash = "#/invoices/inv:inv-r2";
    show({ invoices: invoiceApi(list), capabilities: rights });
    fireEvent.click(await screen.findByRole("button", { name: "Void" }));
    dialog = screen.getByRole("dialog", { name: "Void INV260002?" });
    expect(
      within(dialog).getByText(
        "Money was already paid toward this Invoice, so it cannot be voided. Move or return that payment first.",
      ),
    ).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", { name: "Void Invoice" }),
    ).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    cleanup();

    show({
      invoices: invoiceApi(list),
      capabilities: new Set(["invoices.read"]),
    });
    expect(
      await screen.findByRole("button", { name: "Print Invoice" }),
    ).toBeTruthy();
    // UI standard UX-15 (DL-392): without the right the button shows, disabled, with
    // "Manager only" beside it.
    expect(looks(screen.queryByRole("button", { name: "Adjust" }))).toBe(
      LOCKED,
    );
    expect(looks(screen.queryByRole("button", { name: "Void" }))).toBe(LOCKED);
    cleanup();

    window.location.hash = "#/invoices/inv:inv-d1";
    show({ invoices: invoiceApi(list), capabilities: rights });
    expect(await screen.findByRole("heading", { name: "Draft" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Adjust" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Void" })).toBeNull();
  });

  it("TEST-FE-1924 Owner 08/11/2026: the Invoice page names its Lease by the Lease number", async () => {
    const numbered = {
      ...lease("lease-101", "U101", "cust-sok", "Sok Dara"),
      lease_number: "U101L0026",
    };
    show({
      leases: {
        list: vi
          .fn()
          .mockResolvedValue({ items: [numbered], next_cursor: null }),
      },
    });
    fireEvent.click(await screen.findByRole("link", { name: "INV260001" }));
    expect(
      (
        await screen.findByRole("link", { name: "Open Lease U101L0026" })
      ).getAttribute("href"),
    ).toBe("#/leases/lease-101");
  });

  it('TEST-FE-1945 (owner 12/11/2026: "check all card is link to correct place") the list opens on the card its address names: "?show=overdue" shows the overdue Invoices and "?show=paid&period=month" the paid Invoices due this month; a card or a period chosen by hand is kept in the address, and Show all gives the plain address again', async () => {
    window.location.hash = "#/invoices?show=overdue";
    show();
    expect(await screen.findByText("Showing: Total overdue.")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: /^Total overdue/ })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(rows()).toEqual([
      "INV260001Sok DaraU101Rent05/10/2026$450.00$450.00Overdue",
    ]);
    cleanup();

    // Home's "Paid this month": the paid Invoices due in October, of every type.
    const list = [
      ...invoices(),
      invoice("inv-p1", "INV260006", {
        customer: "cust-chan",
        lease: "lease-201",
        status: "PAID",
        total: 5000,
        paid: 5000,
      }),
    ];
    window.location.hash = "#/invoices?show=paid&period=month";
    show({ invoices: invoiceApi(list) });
    expect(await screen.findByText("Showing: Total paid.")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "This month" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    // INV260003 is paid too, but is due in November.
    expect(rows()).toEqual([
      "INV260006Chan VannaU201Rent05/10/2026$50.00$0.00Paid",
    ]);

    // By hand: another card, then every month, then the whole list.
    fireEvent.click(screen.getByRole("button", { name: /^Total overdue/ }));
    expect(window.location.hash).toBe("#/invoices?show=overdue&period=month");
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(window.location.hash).toBe("#/invoices?show=overdue");
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(window.location.hash).toBe("#/invoices");
    expect(rows()).toHaveLength(6);
  });

  it("TEST-FE-2135 UI v81 module batch 3: the Invoice page has its own head: Back to Invoices on top, the number as the page's heading with its status, the summary, and the buttons on the right; a user with the rights sees no Manager only beside Adjust and Void", async () => {
    show();
    fireEvent.click(await screen.findByRole("link", { name: "INV260001" }));
    const title = await screen.findByRole("heading", {
      level: 1,
      name: "INV260001",
    });
    const head = box(title.closest("header.ui-pagehead"));
    expect(head.firstElementChild).toBe(
      screen.getByRole("button", { name: /^Back to/ }),
    );
    expect(within(head).getByText("Overdue")).toBeTruthy();
    expect(within(head).getByText("Rent · Sok Dara · U101")).toHaveClass(
      "ui-pagehead-sub",
    );
    const actions = box(head.querySelector(".ui-pagehead-actions"));
    const parts = [...actions.children].map((part) => part.textContent);
    // Owner 23/11/2026 (phone button fixes): each button is one unit with its note; on a phone
    // Print, Adjust and Void sit in the "More" menu (CSS shows the menu under 640 px and the
    // buttons from 640 px).
    // UI standard UX-10 and UX-12 (DL-388): the red button is the leftmost and the filled main
    // button, Receive payment, the rightmost.
    // UI standard UX-15 (DL-392): a user with the rights sees no "Manager only".
    expect(parts).toEqual([
      "Void",
      "Print Invoice",
      "Adjust",
      "More",
      "Receive payment",
    ]);
    expect(actions.lastElementChild).toHaveClass("ui-btn", "primary");
    const units = [...actions.querySelectorAll(".ui-withnote")];
    expect(
      units.map((unit) => [...unit.children].map((c) => c.textContent)),
    ).toEqual([["Void"], ["Adjust"]]);
    // "Manager only" is text beside the button, never inside it.
    expect(screen.getByRole("button", { name: "Adjust" }).textContent).toBe(
      "Adjust",
    );
    // Void is red, like every destructive button.
    expect(screen.getByRole("button", { name: "Void" })).toHaveClass("danger");
    expect(screen.getByRole("button", { name: "Print Invoice" })).toHaveClass(
      "ui-nophone",
    );
    // The phone's menu: the word "More", then Print, Adjust and Void, with no note for a user
    // with the rights.
    const menu = actions.querySelector<HTMLDetailsElement>(
      ".ui-phoneonly details",
    );
    if (menu === null) throw new Error("no More menu");
    const summary = box(menu.querySelector("summary"));
    expect(summary.textContent).toBe("More");
    expect(summary.querySelector("svg")).not.toBeNull();
    menu.open = true;
    fireEvent(menu, new Event("toggle"));
    const list = await waitFor(() =>
      box(menu.querySelector(".ui-rowmenu-list")),
    );
    expect([...list.children].map((part) => part.textContent)).toEqual([
      "Print Invoice",
      "Adjust",
      "Void",
    ]);
    expect(within(list).getByRole("button", { name: "Void" })).toHaveClass(
      "danger",
    );
  });

  it("TEST-FE-2786 (UX-15, DL-392) an overdue Invoice: Adjust and Void need a right; a user with it sees them enabled and no Manager only, a user without it sees them disabled with Manager only beside them", async () => {
    // Opens the phone's "More" menu of the head and returns its list.
    const openMore = async (head: HTMLElement): Promise<HTMLElement | null> => {
      const menu = head.querySelector<HTMLDetailsElement>(
        ".ui-phoneonly details",
      );
      if (menu === null) return null;
      menu.open = true;
      fireEvent(menu, new Event("toggle"));
      return waitFor(() => box(menu.querySelector(".ui-rowmenu-list")));
    };
    const RIGHTS = [
      ["Adjust", "invoices.adjust"],
      ["Void", "invoices.void"],
    ] as const;

    // Every right.
    window.location.hash = "#/invoices/inv:inv-r1";
    show();
    let head = box(
      (
        await screen.findByRole("heading", { level: 1, name: "INV260001" })
      ).closest("header.ui-pagehead"),
    );
    for (const [name, right] of RIGHTS)
      expect
        .soft(
          looks(within(head).queryByRole("button", { name })),
          `${name} in the head for a user with ${right}`,
        )
        .toBe(OPEN);
    let list = await openMore(head);
    expect
      .soft(list, 'the "More" menu for a user with every right')
      .not.toBeNull();
    if (list !== null)
      for (const [name, right] of RIGHTS)
        expect
          .soft(
            looks(within(list).queryByRole("button", { name })),
            `${name} in the "More" menu for a user with ${right}`,
          )
          .toBe(OPEN);
    expect
      .soft(
        head.textContent,
        'the head, the "More" menu included, for a user with every right',
      )
      .not.toContain("Manager only");
    cleanup();

    // invoices.read only.
    window.location.hash = "#/invoices/inv:inv-r1";
    show({ capabilities: new Set(["invoices.read"]) });
    head = box(
      (
        await screen.findByRole("heading", { level: 1, name: "INV260001" })
      ).closest("header.ui-pagehead"),
    );
    for (const [name, right] of RIGHTS) {
      const control = within(head).queryByRole("button", { name });
      expect
        .soft(looks(control), `${name} in the head for a user without ${right}`)
        .toBe(LOCKED);
      if (control !== null) {
        fireEvent.click(control);
        expect
          .soft(
            screen.queryByRole("dialog"),
            `${name} for a user without ${right}: a click opens no dialog`,
          )
          .toBeNull();
      }
    }
    list = await openMore(head);
    expect
      .soft(list, 'the "More" menu for a user with invoices.read only')
      .not.toBeNull();
    if (list !== null)
      for (const [name, right] of RIGHTS)
        expect
          .soft(
            looks(within(list).queryByRole("button", { name })),
            `${name} in the "More" menu for a user without ${right}`,
          )
          .toBe(LOCKED);
  });

  it("TEST-FE-2136 UI v81 module batch 3: the History names the person for every step: who saved the Draft, who issued it or automatic billing, who adjusted and who voided", async () => {
    const named = (
      found: InvoiceResource,
      evidence: Record<string, unknown>,
      extra: Partial<InvoiceResource> = {},
    ): InvoiceResource => ({
      ...found,
      ...extra,
      evidence: {
        ...found.evidence,
        ...evidence,
      } as InvoiceResource["evidence"],
    });
    const [rent, part, , draft, voided] = invoices() as [
      InvoiceResource,
      InvoiceResource,
      InvoiceResource,
      InvoiceResource,
      InvoiceResource,
    ];
    const names = { "actor-dara": "Chan Sophea", "actor-mgr": "Kim Leakhena" };
    const list = [
      // Saved as a Draft by a person, issued later by another.
      named(rent, {
        created_at: "2026-09-24T02:00:00Z",
        created_by: "actor-dara",
        issued_at: "2026-09-25T00:00:00Z",
        issued_by: "actor-mgr",
        actor_names: names,
      }),
      // Issued by automatic billing: made and issued at once by the app, which has no name.
      named(part, {
        created_at: "2026-10-25T00:00:00Z",
        created_by: "actor-billing",
        issued_at: "2026-10-25T00:00:00Z",
        issued_by: "actor-billing",
        actor_names: {},
      }),
      named(draft, { created_by: "actor-dara", actor_names: names }),
      named(
        voided,
        {
          created_at: "2026-09-25T00:00:00Z",
          created_by: "actor-mgr",
          issued_at: "2026-09-25T00:00:00Z",
          issued_by: "actor-mgr",
          actor_names: names,
        },
        {
          adjustments: [
            {
              reason: "Typed the wrong amount",
              occurred_at: "2026-09-26T03:00:00Z",
              actor_id: "actor-mgr",
            },
          ],
          void_event: {
            reason: "Billed twice",
            occurred_at: "2026-09-27T04:00:00Z",
            actor_id: "actor-mgr",
          },
        },
      ),
    ];
    const history = async (number: string) => {
      window.location.hash = "#/invoices";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      fireEvent.click(await screen.findByRole("link", { name: number }));
      const card = box(
        (await screen.findByRole("heading", { name: "History" })).closest(
          "section",
        ),
      );
      return within(card)
        .getAllByRole("listitem")
        .map((item) => item.firstElementChild?.firstChild?.textContent);
    };
    show({ invoices: invoiceApi(list) });
    expect(await history("INV260001")).toEqual(
      expect.arrayContaining([
        "Draft saved by Chan Sophea",
        "Issued by Kim Leakhena",
      ]),
    );
    expect(await history("INV260002")).toEqual(["Issued by automatic billing"]);
    expect(await history("INV260005")).toEqual([
      "Issued by Kim Leakhena",
      "Adjusted by Kim Leakhena: Typed the wrong amount",
      "Voided by Kim Leakhena: Billed twice",
    ]);
    window.location.hash = "#/invoices";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    fireEvent.click(await screen.findByRole("link", { name: "Draft" }));
    const card = box(
      (await screen.findByRole("heading", { name: "History" })).closest(
        "section",
      ),
    );
    expect(within(card).getByText("Draft saved by Chan Sophea")).toBeTruthy();
  });

  it("TEST-FE-2137 UI v81 module batch 3: beside an Invoice the shared Customer card shows the Customer's phone, Paid on time, Credit and Unpaid Invoices, with Open Lease and All Invoices for the Unit under it", async () => {
    const get = vi.fn<CustomerApi["get"]>((id) =>
      Promise.resolve({
        customer_id: id,
        legal_name: "Sok Dara",
        phone_number: "012 345 678",
        active: true,
      } as CustomerDetail),
    );
    const read = vi.fn<CustomerLedgerApi["read"]>().mockResolvedValue({
      section: "history",
      items: [],
      position: { credit_usd_cents: "2500", total_owed_usd_cents: "45000" },
    } as unknown as LedgerReply);
    const customerPaidOnTime = vi
      .fn()
      .mockResolvedValue({ on_time: 9, invoice_count: 11 });
    const customers = customerApi();
    render(
      <InvoicesPage
        active
        actorId="actor-1"
        capabilities={null}
        customerApi={{ ...customers, get }}
        invoiceApi={invoiceApi()}
        language="en"
        leaseApi={leaseApi()}
        ledgerApi={{ read }}
        propertyId="property-1"
        reports={{ customerPaidOnTime }}
        today={TODAY}
      />,
    );
    fireEvent.click(await screen.findByRole("link", { name: "INV260001" }));
    const card = box(
      (await screen.findByRole("heading", { name: "Customer" })).closest(
        "section",
      ),
    );
    expect(await within(card).findByText("012 345 678")).toBeTruthy();
    expect(await within(card).findByText("9 of 11 Invoices")).toBeTruthy();
    expect(get).toHaveBeenCalledWith("cust-sok");
    expect(
      screen
        .getByRole("link", { name: "All Invoices for U101" })
        .getAttribute("href"),
    ).toBe("#/invoices/for%3Acust-sok");
    expect(screen.getByRole("link", { name: "Open Lease" })).toBeTruthy();
  });

  it("TEST-FE-2248 A raise refused on a fully paid line offers Bill the missed amount: it makes a Draft Invoice for the same Customer and Lease that names the missed line, saves once after no answer, opens the Draft, and needs invoices.create", async () => {
    const draft: InvoiceResource = {
      ...invoice("inv-m1", "INV260006", {
        customer: "cust-sok",
        lease: "lease-101",
        category: "MISCELLANEOUS_CHARGES",
        status: "DRAFT",
        due: null,
        total: 1250,
      }),
      invoice_type: "UTILITIES",
      missed_on: {
        invoice_id: "inv-u1",
        invoice_number: "INV260003",
        line_id: "inv-u1-line",
      },
    };
    const api = invoiceApi([...invoices(), draft]);
    api.adjust = vi
      .fn()
      .mockRejectedValue(
        new InvoiceClientError(409, "INVOICE_LINE_FULLY_PAID", false),
      );
    const create = vi
      .fn()
      .mockRejectedValueOnce(new InvoiceClientError(null, "NETWORK", true))
      .mockResolvedValue(draft);
    api.createWithItems = create;
    const raise = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Adjust" }));
      const dialog = screen.getByRole("dialog", { name: "Adjust INV260003" });
      fireEvent.click(within(dialog).getByLabelText("Raise the amount"));
      fireEvent.change(within(dialog).getByLabelText("Amount"), {
        target: { value: "12.50" },
      });
      fireEvent.change(within(dialog).getByLabelText("Reason"), {
        target: { value: "Meter read wrong" },
      });
      fireEvent.change(within(dialog).getByLabelText("What approves it"), {
        target: { value: "Owner message 14/11/2026" },
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Save Adjustment" }),
      );
      expect(
        await within(dialog).findByText(
          "This line is paid in full, so it cannot be raised. Bill the missed amount on a new Invoice. The new Invoice keeps the type of this Invoice.",
        ),
      ).toBeTruthy();
      return dialog;
    };

    window.location.hash = "#/invoices/inv:inv-u1";
    show({ invoices: api, capabilities: new Set(["invoices.adjust"]) });
    const locked = await raise();
    expect(
      within(locked).queryByRole("button", { name: "Bill the missed amount" }),
    ).toBeNull();
    cleanup();

    show({
      invoices: api,
      capabilities: new Set(["invoices.adjust", "invoices.create"]),
    });
    const dialog = await raise();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Bill the missed amount" }),
    );
    expect(
      await within(dialog).findByText(
        "We could not tell if this was saved. Press the button again: it is saved only once.",
      ),
    ).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Bill the missed amount" }),
    );
    await waitFor(() => {
      expect(window.location.hash).toBe("#/invoices/inv%3Ainv-m1");
    });
    const calls = create.mock.calls as unknown[][];
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[0]).toEqual([
      "property-1",
      {
        customer_id: "cust-sok",
        lease_id: "lease-101",
        reason: "Meter read wrong",
        evidence_reference: "Owner message 14/11/2026",
        items: [
          {
            charge_id: expect.any(String) as string,
            description: "Missed amount: Electricity (Invoice INV260003)",
            quantity: 1,
            unit_price: { currency: "USD", minor_units: 1250 },
          },
        ],
        missed_on_invoice_line_id: "inv-u1-line",
      },
      expect.any(String),
    ]);
    expect(await screen.findByRole("heading", { name: "Draft" })).toBeTruthy();
  });

  it("TEST-FE-2249 An Invoice for a missed amount shows the type of what was missed and a link to the Invoice where the amount was missed", async () => {
    const missed: InvoiceResource = {
      ...invoice("inv-m1", "INV260006", {
        customer: "cust-sok",
        lease: "lease-101",
        category: "MISCELLANEOUS_CHARGES",
        issued: "2026-10-25",
        due: "2026-11-01",
        total: 1250,
      }),
      invoice_type: "UTILITIES",
      missed_on: {
        invoice_id: "inv-u1",
        invoice_number: "INV260003",
        line_id: "inv-u1-line",
      },
    };
    window.location.hash = "#/invoices/inv:inv-m1";
    show({ invoices: invoiceApi([...invoices(), missed]) });
    const link = await screen.findByRole("link", {
      name: "Missed amount of Invoice INV260003",
    });
    expect(link.getAttribute("href")).toBe("#/invoices/inv%3Ainv-u1");
    expect(screen.getByText("Utilities · Sok Dara · U101")).toBeTruthy();
    cleanup();

    // Another Invoice has no such line.
    window.location.hash = "#/invoices/inv:inv-u1";
    show();
    expect(
      await screen.findByRole("heading", { name: "INV260003" }),
    ).toBeTruthy();
    expect(screen.queryByText(/Missed amount of Invoice/)).toBeNull();
  });

  it("TEST-FE-2257 A Late-payment Invoice shows the type Late-payment and a link to the Invoice that was late, and Adjust only lowers it", async () => {
    const late: InvoiceResource = {
      ...invoice("inv-l1", "INV260007", {
        customer: "cust-sok",
        lease: "lease-101",
        category: "MISCELLANEOUS_CHARGES",
        issued: "2026-11-06",
        due: "2026-11-06",
        total: 8000,
      }),
      invoice_type: "LATE_PAYMENT",
      late_payment_of: { invoice_id: "inv-u1", invoice_number: "INV260003" },
    };
    window.location.hash = "#/invoices/inv:inv-l1";
    show({
      invoices: invoiceApi([...invoices(), late]),
      capabilities: new Set(["invoices.adjust"]),
    });
    const link = await screen.findByRole("link", {
      name: "Late-payment charge of Invoice INV260003",
    });
    expect(link.getAttribute("href")).toBe("#/invoices/inv%3Ainv-u1");
    expect(screen.getByText("Late-payment · Sok Dara · U101")).toBeTruthy();
    // The charge only goes down: Adjust offers to lower it, never to raise it.
    fireEvent.click(screen.getByRole("button", { name: "Adjust" }));
    const adjust = screen.getByRole("dialog", { name: "Adjust INV260007" });
    expect(
      within(adjust).getByRole("radio", { name: "Lower the amount" }),
    ).toBeTruthy();
    expect(
      within(adjust).queryByRole("radio", { name: "Raise the amount" }),
    ).toBeNull();
    cleanup();

    // Another Invoice has no such line.
    window.location.hash = "#/invoices/inv:inv-u1";
    show();
    expect(
      await screen.findByRole("heading", { name: "INV260003" }),
    ).toBeTruthy();
    expect(screen.queryByText(/Late-payment charge of Invoice/)).toBeNull();
  });
});

describe("One building chosen in the side menu (DL-250)", () => {
  const LOADING = "Loading the Invoices…";
  const ONE = "building-1";
  const TWO = "building-2";

  const building = (id: string, name: string, order: number): Building => ({
    building_id: id,
    property_id: "property-1",
    name_en: name,
    name_km: null,
    address_text: null,
    description: null,
    takes_short_stays: false,
    sort_order: order,
    removed: false,
    unit_count: 1,
    version: 1,
  });

  const LEASES = {
    items: [
      {
        ...lease("lease-101", "U101", "cust-sok", "Sok Dara"),
        unit_id: "unit-101",
      },
      {
        ...lease("lease-201", "U201", "cust-chan", "Chan Vanna"),
        unit_id: "unit-201",
      },
    ],
    next_cursor: null,
  };
  const UNITS = {
    items: [
      { unit_id: "unit-101", unit_number: "U101", building_id: ONE },
      { unit_id: "unit-201", unit_number: "U201", building_id: TWO },
    ],
    next_cursor: null,
  };

  /** A read that answers or fails when the test says so. */
  const later = () => {
    let answer: (value: unknown) => void = () => undefined;
    let fail: (reason: Error) => void = () => undefined;
    const promise = new Promise<unknown>((resolve, reject) => {
      answer = resolve;
      fail = reject;
    });
    return { promise, answer, fail };
  };

  /** What the page shows, in one line: a total, the Invoices, the notices and Retry. */
  const page = (): string => {
    if (screen.queryByText(LOADING) !== null) return LOADING;
    const card = screen.queryByRole("button", {
      name: /^Total Invoice amount: /,
    });
    const total =
      card?.getAttribute("aria-label") ??
      (document.body.textContent.includes("$")
        ? "An amount with no card."
        : "No total.");
    const numbers = screen
      .queryAllByRole("link", { name: /^(INV\d+|Draft)$/ })
      .map((link) => link.textContent);
    const notices = [...document.querySelectorAll(".ui-notice p")].map(
      (notice) => notice.textContent,
    );
    return [
      total,
      `Invoices: ${numbers.join(", ") || "none"}.`,
      `Notice: ${notices.join(" ") || "none."}`,
      screen.queryByRole("button", { name: "Retry" }) === null
        ? "No Retry."
        : "Retry.",
    ].join(" ");
  };

  const EVERY =
    "Total Invoice amount: $955.00. Invoices: Draft, INV260003, INV260002, INV260006, INV260005, INV260001. Notice: none. No Retry.";
  // The guest's INV260006 has no Lease and no Unit, so it shows under every building (DL-250).
  const ONLY_TWO =
    "Total Invoice amount: $475.00. Invoices: INV260002, INV260006, INV260005. Notice: none. No Retry.";
  const instead = (sentence: string, retry: boolean) =>
    `No total. Invoices: none. Notice: ${sentence} ${retry ? "Retry." : "No Retry."}`;
  const NO_LEASES = instead(
    "The Leases could not be loaded, so the app does not know which Invoices belong to Building Two. Press Retry, or choose All buildings in the menu.",
    true,
  );
  const NO_UNITS = instead(
    "The Units could not be loaded, so the app does not know which Invoices belong to Building Two. Press Retry, or choose All buildings in the menu.",
    true,
  );
  const NO_RIGHT = instead(
    "Your account cannot see Leases, so the app does not know which Invoices belong to Building Two. Choose All buildings in the menu to see the Invoices.",
    false,
  );

  /** Waits for what the page must show; when it does not come, the test goes on and says so. */
  const sees = async (where: string, expected: string) => {
    await waitFor(
      () => {
        if (page() !== expected) throw new Error("not yet");
      },
      { timeout: 5_000 },
    ).catch(() => undefined);
    const found = page();
    expect
      .soft(
        found,
        `Invoices, ${where}: expected "${expected}"; found "${found}"`,
      )
      .toBe(expected);
  };

  const choose = (buildingId: string) => {
    fireEvent.change(screen.getByRole("combobox", { name: "Building" }), {
      target: { value: buildingId },
    });
  };

  /** Presses Retry; false, and a failed check, when the page has none. */
  const pressRetry = (where: string): boolean => {
    const retry = screen.queryByRole("button", { name: "Retry" });
    expect
      .soft(retry, `Invoices, ${where}: there is no Retry to press`)
      .not.toBeNull();
    if (retry === null) return false;
    fireEvent.click(retry);
    return true;
  };

  /** Opens the page with All buildings, where every Invoice shows, then chooses Building Two. */
  const openTwo = async (
    where: string,
    reads: {
      leases?: LeaseApi["list"];
      customers?: CustomerApi["list"];
      units?: UnitApi["list"];
      capabilities?: ReadonlySet<string>;
    } = {},
  ) => {
    const guest = invoice("inv-g1", "INV260006", {
      customer: "cust-guest",
      lease: null,
      total: 2500,
    });
    render(
      <BuildingChoiceProvider
        buildingApi={{
          list: vi.fn().mockResolvedValue({
            items: [
              building(ONE, "Building One", 0),
              building(TWO, "Building Two", 1),
            ],
            can_manage: false,
          }),
        }}
        propertyId="property-1"
        refreshKey="invoices"
        unitApi={{ list: reads.units ?? vi.fn().mockResolvedValue(UNITS) }}
      >
        <BuildingSwitch language="en" />
        <InvoicesPage
          active
          capabilities={reads.capabilities ?? null}
          customerApi={
            reads.customers ? { list: reads.customers } : customerApi()
          }
          invoiceApi={invoiceApi([...invoices(), guest])}
          language="en"
          leaseApi={{ list: reads.leases ?? vi.fn().mockResolvedValue(LEASES) }}
          propertyId="property-1"
          today={TODAY}
        />
      </BuildingChoiceProvider>,
    );
    await screen.findByRole("combobox", { name: "Building" });
    choose("");
    await sees(`All buildings, ${where}`, EVERY);
    choose(TWO);
  };

  /** The device keeps the choice, so each part ends with All buildings. */
  const close = async (where: string) => {
    choose("");
    await sees(`All buildings again, ${where}`, EVERY);
    cleanup();
  };

  it("TEST-FE-2945 (UX-45, DL-250) with one building chosen, Invoices shows a total and a list only when the app knows which Invoices belong to that building: a Lease or Units read that fails shows a notice with Retry, a person who may not read Leases sees a notice without Retry, and All buildings still shows every Invoice", async () => {
    const refused = () => vi.fn().mockRejectedValue(new Error("offline"));

    let where = "every list answers";
    await openTwo(where);
    await sees(`Building Two chosen, ${where}`, ONLY_TWO);
    await close(where);

    where = "the Lease list fails";
    const secondLeases = later();
    await openTwo(where, {
      leases: vi
        .fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockReturnValueOnce(secondLeases.promise)
        .mockResolvedValue(LEASES),
    });
    await sees(`Building Two chosen, ${where}`, NO_LEASES);
    choose("");
    await sees(`All buildings chosen, ${where}`, EVERY);
    choose(TWO);
    if (pressRetry(`Building Two chosen, ${where}`)) {
      await sees("Building Two chosen, Retry reads the Leases", LOADING);
      secondLeases.fail(new Error("offline"));
      await sees("Building Two chosen, the Leases fail again", NO_LEASES);
      if (pressRetry("Building Two chosen, the Leases fail again"))
        await sees("Building Two chosen, Retry read the Leases", ONLY_TWO);
    }
    await close(where);

    where = "the Lease list and the Customer list fail";
    await openTwo(where, { leases: refused(), customers: refused() });
    await sees(`Building Two chosen, ${where}`, NO_LEASES);
    await close(where);

    where = "the person may not read Leases";
    await openTwo(where, {
      leases: refused(),
      capabilities: new Set(["invoices.read", "customers.read", "units.read"]),
    });
    await sees(`Building Two chosen, ${where}`, NO_RIGHT);
    await close(where);

    where = "the Units are not read yet";
    const firstUnits = later();
    const secondUnits = later();
    await openTwo(where, {
      units: vi
        .fn()
        .mockReturnValueOnce(firstUnits.promise)
        .mockReturnValueOnce(secondUnits.promise)
        .mockResolvedValue(UNITS),
    });
    await sees(`Building Two chosen, ${where}`, LOADING);
    where = "the Units read fails";
    firstUnits.fail(new Error("offline"));
    await sees(`Building Two chosen, ${where}`, NO_UNITS);
    if (pressRetry(`Building Two chosen, ${where}`)) {
      await sees("Building Two chosen, Retry reads the Units", LOADING);
      secondUnits.answer(UNITS);
      await sees("Building Two chosen, Retry read the Units", ONLY_TWO);
    }
    await close(where);

    where = "only the Customer list fails";
    await openTwo(where, { customers: refused() });
    await sees(`Building Two chosen, ${where}`, ONLY_TWO);
    await close(where);
  });

  describe("The list of buildings is slow or fails (task T111)", () => {
    beforeEach(() => {
      // A device of its own: Node on some computers has no storage that works in a test.
      const values = new Map<string, string>();
      vi.stubGlobal("localStorage", {
        clear: () => {
          values.clear();
        },
        getItem: (key: string) => values.get(key) ?? null,
        removeItem: (key: string) => {
          values.delete(key);
        },
        setItem: (key: string, value: string) => {
          values.set(key, value);
        },
      });
    });

    afterEach(() => {
      cleanup();
      vi.unstubAllGlobals();
    });

    const good: BuildingApi["list"] = () =>
      Promise.resolve({
        items: [
          building(ONE, "Building One", 0),
          building(TWO, "Building Two", 1),
        ],
        can_manage: false,
      });
    const broken: BuildingApi["list"] = () =>
      Promise.reject(new Error("offline"));

    /** The total and the Invoices only: TEST-FE-3009 measures the notice under the switch. */
    const amountsOf = (line: string) => line.replace(/ Notice: .*$/, "");
    const amounts = () => amountsOf(page());

    /** Opens Invoices as the app does: another page of the app reads the buildings again. */
    const open = (list: BuildingApi["list"]) => {
      const guest = invoice("inv-g1", "INV260006", {
        customer: "cust-guest",
        lease: null,
        total: 2500,
      });
      const buildingApi = { list };
      const unitApi = { list: vi.fn().mockResolvedValue(UNITS) };
      const customers = customerApi();
      const invoicesRead = invoiceApi([...invoices(), guest]);
      const leases = { list: vi.fn().mockResolvedValue(LEASES) };
      const tree = (shown: string) => (
        <BuildingChoiceProvider
          buildingApi={buildingApi}
          propertyId="property-1"
          refreshKey={shown}
          unitApi={unitApi}
        >
          <BuildingSwitch language="en" />
          <InvoicesPage
            active={shown === "invoices"}
            capabilities={null}
            customerApi={customers}
            invoiceApi={invoicesRead}
            language="en"
            leaseApi={leases}
            propertyId="property-1"
            today={TODAY}
          />
        </BuildingChoiceProvider>
      );
      const view = render(tree("invoices"));
      return {
        openPage: (shown: string) => {
          view.rerender(tree(shown));
        },
      };
    };

    const shows = async (expected: string, message: string) => {
      await waitFor(
        () => {
          if (amounts() !== expected) throw new Error("not yet");
        },
        { timeout: 2_000 },
      ).catch(() => undefined);
      const found = amounts();
      expect.soft(found, `${message}; found "${found}"`).toBe(expected);
    };
    const showsTwo = (state: string) =>
      shows(
        amountsOf(ONLY_TWO),
        `Building Two is chosen and the list of buildings ${state}: the total must be $475.00, not $955.00 of all buildings`,
      );
    const showsEvery = (state: string) =>
      shows(
        amountsOf(EVERY),
        `All buildings is chosen and the list of buildings ${state}: the total must be $955.00`,
      );

    /** Notes each moment that the page shows the total of all buildings. */
    const watchForEvery = () => {
      let seen = false;
      const observer = new MutationObserver(() => {
        if (amounts() === amountsOf(EVERY)) seen = true;
      });
      observer.observe(document.body, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      });
      return (state: string) => {
        observer.disconnect();
        expect
          .soft(
            seen,
            `Building Two is chosen and the list of buildings ${state}: for a moment the total was $955.00 of all buildings`,
          )
          .toBe(false);
      };
    };

    /** A visit where every read works and the person chooses Building Two. */
    const visit = async (list: BuildingApi["list"]) => {
      window.localStorage.clear();
      const app = open(list);
      await screen.findByRole("combobox", { name: "Building" });
      await showsEvery("was read");
      choose(TWO);
      await showsTwo("was read");
      return app;
    };

    it("TEST-FE-3003 (UX-45, DL-250) with one building chosen, the total and the list of Invoices stay those of that building while the list of buildings is read after a reload, and when that read fails at once or after a page change; All buildings, and a device with no choice, show every Invoice without a wait", async () => {
      for (const device of ["the last visit", "only the choice"]) {
        const prepare = async () => {
          if (device === "the last visit") {
            await visit(good);
            cleanup();
          } else {
            window.localStorage.clear();
            window.localStorage.setItem(BUILDING_KEY, TWO);
          }
        };
        const kept = `(the device keeps ${device})`;

        // INB-02: a reload, and the list of buildings takes long.
        await prepare();
        const slow = later();
        let isTwoOnly = watchForEvery();
        open(() => slow.promise as ReturnType<BuildingApi["list"]>);
        await showsTwo(`is still being read ${kept}`);
        slow.answer(await good("property-1"));
        await showsTwo(`was read late ${kept}`);
        isTwoOnly(`was read late ${kept}`);
        cleanup();

        // INB-01: a reload, and the list of buildings fails.
        await prepare();
        isTwoOnly = watchForEvery();
        open(broken);
        await showsTwo(`failed ${kept}`);
        isTwoOnly(`failed ${kept}`);
        cleanup();
      }

      // INB-01: the list was read, and the read of the next page fails.
      const app = await visit(
        vi
          .fn<BuildingApi["list"]>()
          .mockImplementationOnce(good)
          .mockImplementation(broken),
      );
      const isTwoOnly = watchForEvery();
      app.openPage("home");
      app.openPage("invoices");
      await act(async () => {
        await new Promise((done) => {
          setTimeout(done, 0);
        });
      });
      await showsTwo("failed after a page change");
      isTwoOnly("failed after a page change");
      const box = screen.queryByRole("combobox", { name: "Building" });
      expect
        .soft(
          box,
          "The list of buildings failed after a page change: there is no switch to choose All buildings",
        )
        .not.toBeNull();
      if (box !== null) choose("");
      await showsEvery("failed after a page change");
      cleanup();

      // As today: with no choice on the device nothing waits for the list of buildings.
      for (const [state, list] of [
        ["is still being read", () => new Promise<never>(() => undefined)],
        ["failed", broken],
      ] as const) {
        window.localStorage.clear();
        open(list);
        await showsEvery(state);
        cleanup();
      }
    });
  });
});

/** A browser moves the focus to the button that is pressed; `fireEvent.click` does not. */
function focusPressed(event: Event): void {
  if (event.target instanceof Element) event.target.closest("button")?.focus();
}

describe("The page of one Invoice after a conflict (UX-45)", () => {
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
  const NOT_FOUND = "This Invoice was not found, or you may not see it.";
  const SENTENCES = [
    LOADING_AGAIN,
    NOT_LOADED,
    SHOWN_AGAIN,
    NOT_FOUND,
    "Loading the Invoice…",
    "The Invoices could not be loaded. Check the connection and try again.",
  ];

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

  const type = (label: string, value: string) => {
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText(label), {
      target: { value },
    });
  };

  /** Each button on the page; the Back link names the page that the person came from. */
  const buttons = (): string[] =>
    [...document.querySelectorAll("button")].map((button) => {
      const name = button.textContent.trim();
      return `${name.startsWith("Back to") ? "Back" : name}${button.disabled ? " (off)" : ""}`;
    });

  const words = (which: string, says: string[], shown: string[]) =>
    `${which}, ${says.length === 0 ? "no sentence about it" : says.map((one) => `"${one}"`).join(" and ")}, buttons: ${shown.join(", ") || "none"}`;

  /** What the page shows. The old and the new Invoice have different amounts. */
  const pageNow = (oldAmount: string, newAmount: string) => {
    const text = document.body.textContent;
    return words(
      text.includes(oldAmount)
        ? "the old Invoice"
        : text.includes(newAmount)
          ? "the new Invoice"
          : "no Invoice",
      SENTENCES.filter((sentence) => text.includes(sentence)),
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

  const DIALOGS: {
    name: string;
    invoiceId: string;
    command: "issue" | "void" | "adjust" | "deleteDraft";
    send: string;
    fill: () => void;
  }[] = [
    {
      name: "Issue Invoice",
      invoiceId: "inv-d1",
      command: "issue",
      send: "Issue Invoice",
      fill: () => undefined,
    },
    {
      name: "Void",
      invoiceId: "inv-r1",
      command: "void",
      send: "Void Invoice",
      fill: () => {
        type("Reason", "Test reason");
      },
    },
    {
      name: "Adjust",
      invoiceId: "inv-r1",
      command: "adjust",
      send: "Save Adjustment",
      fill: () => {
        fireEvent.click(screen.getByLabelText("Lower the amount"));
        type("Amount", "50");
        type("Reason", "Test reason");
        type("What approves it", "Test message");
      },
    },
    {
      name: "Delete Draft",
      invoiceId: "inv-d1",
      command: "deleteDraft",
      send: "Delete Draft",
      fill: () => undefined,
    },
  ];

  it("TEST-FE-2953 (UX-42, UX-45) Issue, Void, Adjust and Delete Draft: after a conflict the old Invoice goes at once and the page says that it is read again; when that read fails a notice with Retry says so; the Invoice shows again, under the sentence that says so, only when a read works; an Invoice that is not found says that; the focus stays on the page and nothing is sent again", async () => {
    const openAfterConflict = async (dialog: (typeof DIALOGS)[number]) => {
      cleanup();
      const list = invoices();
      const old = list.find((item) => item.id === dialog.invoiceId);
      if (old === undefined) throw new Error("No Invoice");
      const now = Number(old.original_total.minor_units) + 200;
      const changed: InvoiceResource = {
        ...old,
        version: 2,
        original_total: usd(now),
        adjusted_total: usd(now),
        outstanding_balance: usd(old.status === "DRAFT" ? 0 : now),
      };
      const api = invoiceApi(list);
      const send = vi.fn(() =>
        Promise.reject(
          new InvoiceClientError(412, "PRECONDITION_FAILED", false),
        ),
      );
      api[dialog.command] = send;
      let held = false;
      let reads = 0;
      let waiting: {
        resolve: (found: InvoiceResource) => void;
        reject: (reason: Error) => void;
      }[] = [];
      api.get = vi.fn(() => {
        reads += 1;
        if (!held) return Promise.resolve(old);
        return new Promise<InvoiceResource>((resolve, reject) => {
          waiting.push({ resolve, reject });
        });
      });
      window.location.hash = `#/invoices/inv:${dialog.invoiceId}`;
      show({ invoices: api });
      await screen.findByRole("button", { name: dialog.name });
      await settled();
      const before = buttons();
      const readsBefore = reads;
      held = true;
      await press(dialog.name);
      dialog.fill();
      await press(dialog.send);

      const amounts = {
        old: `$${String(Number(old.original_total.minor_units) / 100)}.00`,
        new: `$${String(now / 100)}.00`,
      };
      return {
        before,
        changed,
        reads: () => reads - readsBefore,
        sent: () => send.mock.calls.length,
        reading: () => waiting.length > 0,
        settle: async (end: InvoiceResource | Error) => {
          for (const one of waiting)
            if (end instanceof Error) one.reject(end);
            else one.resolve(end);
          waiting = [];
          await settled();
        },
        sees: (moment: string, wanted: string) => {
          const where = `${dialog.name}, then a 412, ${moment}`;
          const found = pageNow(amounts.old, amounts.new);
          expect
            .soft(found, `${where}: expected ${wanted}; found ${found}`)
            .toBe(wanted);
          expect
            .soft(focusState(), `${where}: the focus must stay on the page`)
            .toBe("kept");
        },
      };
    };

    const reading = words("no Invoice", [LOADING_AGAIN], ["Back"]);
    const failed = words("no Invoice", [NOT_LOADED], ["Back", "Retry"]);
    for (const dialog of DIALOGS) {
      const page = await openAfterConflict(dialog);
      expect
        .soft(
          page.reads(),
          `${dialog.name}, then a 412: the Invoice must be read once more`,
        )
        .toBe(1);
      page.sees("the new read runs", reading);
      await page.settle(new Error("offline"));
      page.sees("and the new read fails", failed);
      await press("Retry");
      // Without Retry there is no read to wait for; the check above names that fault.
      if (page.reading()) {
        page.sees("the new read fails, and Retry runs", reading);
        await page.settle(new Error("offline"));
        page.sees("the new read fails, and Retry fails too", failed);
        await press("Retry");
        await page.settle(page.changed);
        page.sees(
          "the new read fails, and then Retry works",
          words("the new Invoice", [SHOWN_AGAIN], page.before),
        );
      }
      expect.soft(page.sent(), `${dialog.name}: the times it was sent`).toBe(1);

      const good = await openAfterConflict(dialog);
      await good.settle(good.changed);
      good.sees(
        "and the new read works",
        words("the new Invoice", [SHOWN_AGAIN], good.before),
      );
    }

    // The conflict can also mean that the person no longer sees this Invoice.
    const missing = words("no Invoice", [NOT_FOUND], ["Back"]);
    const voiding = DIALOGS.find((dialog) => dialog.name === "Void");
    if (voiding === undefined) throw new Error("No Void");
    for (const status of [403, 404]) {
      const page = await openAfterConflict(voiding);
      await page.settle(new InvoiceClientError(status, "NOT_FOUND", false));
      page.sees(`and the new read gets a ${String(status)}`, missing);
    }
    const page = await openAfterConflict(voiding);
    await page.settle({ ...page.changed, property_id: "property-2" });
    page.sees("and the Invoice is now in another Property", missing);
  });

  describe("Adjust, Bill the missed amount and Void after no clear answer", () => {
    // In the open window.
    const UNKNOWN =
      "We could not tell if this was saved. Press the button again: it is saved only once.";
    const REFUSED =
      "This was not saved. The app did not accept it. Check what you entered, or ask the Owner if you may do this.";
    const PAID_IN_FULL =
      "This line is paid in full, so it cannot be raised. Bill the missed amount on a new Invoice. The new Invoice keeps the type of this Invoice.";
    const NOT_KNOWN =
      "It is not known if your change was saved. Press Cancel and check the Invoice before you try again.";
    // On the page.
    const PRESS_UNKNOWN = "It is not known if your change was saved.";
    const CHECK_IT =
      "This is the Invoice as it is now. Check it and its History before you try again.";
    const CHECK_BILL =
      "If it was saved, a new Draft is in the list of Invoices. To be sure, press Adjust and then Bill the missed amount: it is saved only once.";
    const LOADING = "Loading the Invoice…";
    const FAILED =
      "The Invoices could not be loaded. Check the connection and try again.";
    const ADJUSTED = "Adjustment saved.";
    const VOIDED = "The Invoice is void.";
    const ON_PAGE = [
      ...SENTENCES,
      UNKNOWN,
      REFUSED,
      PRESS_UNKNOWN,
      CHECK_IT,
      CHECK_BILL,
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
    const NO_RIGHT = error("a 403", 403, "FORBIDDEN");
    const INVALID = error("a 422", 422, "VALIDATION_ERROR");
    const REFUSALS = [
      error("a 401", 401, "UNAUTHENTICATED"),
      NO_RIGHT,
      error("a 404", 404, "NOT_FOUND"),
      INVALID,
    ];
    const CONFLICT = error("a 409", 409, "CONFLICT");
    const STALE = error("a 412", 412, "PRECONDITION_FAILED");
    const LINE_PAID = error(
      "a 409 that the line is paid in full",
      409,
      "INVOICE_LINE_FULLY_PAID",
    );
    const RUNNING: Answer = {
      how: "a press that still runs",
      give: () => new Promise<void>(() => undefined),
    };
    const SAVED: Answer = { how: "saved", give: () => Promise.resolve() };

    const REASON = "Test reason";
    const LATER = "Later reason";
    const AS_IT_WAS = "the Invoice as it was";
    const OWN = "the adjusted Invoice";
    const OTHER = "the Invoice that another person adjusted";
    const BOTH = "the Invoice with this Adjustment and a later one";
    const VOID = "the void Invoice";
    const NEW_DRAFT = "the new Draft";
    const VOID_BUTTONS = ["Back", "Print Invoice"];

    /** The Invoice after one Adjustment for each reason. */
    const adjustedTo = (
      old: InvoiceResource,
      version: number,
      amount: number,
      reasons: string[],
    ): InvoiceResource => ({
      ...old,
      version,
      adjusted_total: usd(amount),
      outstanding_balance: usd(amount),
      lines: old.lines.map((line) => ({
        ...line,
        adjusted_amount: usd(amount),
        outstanding_balance: usd(amount),
      })),
      adjustments: reasons.map((reason) => ({
        reason,
        occurred_at: "2026-10-25T03:00:00Z",
      })),
    });
    const ownAdjustment = (old: InvoiceResource) =>
      adjustedTo(old, 2, 46250, [REASON]);
    const voidedOne = (old: InvoiceResource): InvoiceResource => ({
      ...old,
      status: "VOID",
      version: 2,
      outstanding_balance: usd(0),
      void_event: { reason: REASON, occurred_at: "2026-10-25T03:00:00Z" },
    });
    const newDraft = (): InvoiceResource => ({
      ...invoice("inv-m1", "INV260006", {
        customer: "cust-sok",
        lease: "lease-101",
        category: "MISCELLANEOUS_CHARGES",
        status: "DRAFT",
        due: null,
        total: 1250,
      }),
      invoice_type: "UTILITIES",
      missed_on: {
        invoice_id: "inv-u1",
        invoice_number: "INV260003",
        line_id: "inv-u1-line",
      },
    });

    interface Save {
      name: string;
      opens: "Adjust" | "Void";
      invoiceId: string;
      command: "adjust" | "createWithItems" | "void";
      send: string;
      /** The buttons of the window, beside Cancel. */
      buttons: string[];
      /** Those buttons: in a window just opened, after an answer that settles nothing new, after
       * no clear answer, and after a refusal that follows one. */
      fresh: string;
      open: string;
      again: string;
      notKnown: string;
      /** What is typed, and what the window says the line goes to. */
      typed: string;
      empty: string;
      checkIt: string;
      /** The server's answer to a save, and the Invoice after it. */
      answer: (old: InvoiceResource) => InvoiceResource;
      after: (old: InvoiceResource) => InvoiceResource;
      /** The Invoice as the server has it when the first press was saved after all. */
      latest: (old: InvoiceResource) => InvoiceResource;
      latestIs: string;
    }
    const ADJUST_BUTTONS = ["Save Adjustment", "Bill the missed amount"];
    const SAVES: Save[] = [
      {
        name: "Adjust",
        opens: "Adjust",
        invoiceId: "inv-r1",
        command: "adjust",
        send: "Save Adjustment",
        buttons: ADJUST_BUTTONS,
        fresh: "Save Adjustment on, Bill the missed amount not there",
        open: "Save Adjustment on, Bill the missed amount not there",
        again: "Save Adjustment on, Bill the missed amount not there",
        notKnown: "Save Adjustment off, Bill the missed amount not there",
        typed: `Raise the amount, "12.50", "${REASON}", "Test message", Rent, October goes from $450.00 to $462.50.`,
        empty: 'nothing chosen, "", "", ""',
        checkIt: CHECK_IT,
        answer: ownAdjustment,
        after: ownAdjustment,
        latest: (old) => adjustedTo(old, 3, 41250, [REASON, LATER]),
        latestIs: BOTH,
      },
      {
        name: "Bill the missed amount",
        opens: "Adjust",
        invoiceId: "inv-u1",
        command: "createWithItems",
        send: "Bill the missed amount",
        buttons: ADJUST_BUTTONS,
        fresh: "Save Adjustment on, Bill the missed amount not there",
        open: "Save Adjustment on, Bill the missed amount on",
        again: "Save Adjustment off, Bill the missed amount on",
        notKnown: "Save Adjustment off, Bill the missed amount off",
        typed: `Raise the amount, "12.50", "${REASON}", "Test message", Electricity goes from $30.00 to $42.50.`,
        empty: 'nothing chosen, "", "", ""',
        checkIt: CHECK_BILL,
        answer: newDraft,
        // The new Draft is an Invoice of its own; this one stays as it is.
        after: (old) => old,
        latest: (old) => old,
        latestIs: AS_IT_WAS,
      },
      {
        name: "Void",
        opens: "Void",
        invoiceId: "inv-r1",
        command: "void",
        send: "Void Invoice",
        buttons: ["Void Invoice"],
        fresh: "Void Invoice on",
        open: "Void Invoice on",
        again: "Void Invoice on",
        notKnown: "Void Invoice off",
        typed: `"${REASON}"`,
        empty: '""',
        checkIt: CHECK_IT,
        answer: voidedOne,
        after: voidedOne,
        latest: voidedOne,
        latestIs: VOID,
      },
    ];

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
      if (fields.length === 0) return "not there";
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
    ) =>
      `${says === null ? "no message" : `"${says}"`}, ${shown}, Cancel on, fields ${fields}`;

    /** What the window has in its fields, and its line about the amounts. */
    const valuesNow = () => {
      const dialog = screen.queryByRole("dialog");
      if (dialog === null) return "no window";
      const radios = [
        ...dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
      ];
      const chosen = radios.find((radio) => radio.checked)?.closest("label");
      const live = dialog.querySelector(".ui-live")?.textContent.trim();
      return [
        ...(radios.length === 0
          ? []
          : [chosen?.textContent.trim() ?? "nothing chosen"]),
        ...[
          ...dialog.querySelectorAll<HTMLInputElement>(
            'input:not([type="radio"])',
          ),
        ].map((field) => `"${field.value}"`),
        ...(live === undefined ? [] : [live]),
      ].join(", ");
    };

    const whichInvoice = () => {
      if (window.location.hash === "#/invoices/inv%3Ainv-m1") return NEW_DRAFT;
      const text = document.body.textContent;
      if (text.includes(`Voided: ${REASON}`)) return VOID;
      const own = text.includes(`Adjusted: ${REASON}`);
      const later = text.includes(`Adjusted: ${LATER}`);
      if (own) return later ? BOTH : OWN;
      if (later) return OTHER;
      return /INV26\d{4}/.test(text) ? AS_IT_WAS : "no Invoice";
    };
    /** The page: which Invoice, its sentences from top to bottom, and its buttons. */
    const pageSays = () => {
      const which = whichInvoice();
      if (which === NEW_DRAFT) return which;
      const text = document.body.textContent;
      return words(
        which,
        ON_PAGE.filter((sentence) => text.includes(sentence)).sort(
          (left, right) => text.indexOf(left) - text.indexOf(right),
        ),
        buttons(),
      );
    };
    /** The page after a save that went through. */
    const donePage = (save: Save, which: string, before: string[]) =>
      save.command === "adjust"
        ? words(which, [ADJUSTED], before)
        : save.command === "void"
          ? words(VOID, [VOIDED], VOID_BUTTONS)
          : NEW_DRAFT;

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
      for (const sentence of [...ON_PAGE, NOT_KNOWN, PAID_IN_FULL])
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
     * The page of one Invoice. Its reads can be held, and each press gets the answer of the test.
     * `savedAtFirst`: the server saved the first press, also when its answer got lost.
     */
    const openInvoice = async (save: Save, savedAtFirst = false) => {
      cleanup();
      const list = invoices();
      const old = list.find((item) => item.id === save.invoiceId);
      if (old === undefined) throw new Error("No Invoice");
      const api = invoiceApi(list);
      let now = old;
      let recorded = savedAtFirst;
      let held = false;
      let reads = 0;
      let waiting: {
        resolve: (found: InvoiceResource) => void;
        reject: (reason: Error) => void;
      }[] = [];
      let answer = SAVED;
      api.get = vi.fn((id: string) => {
        if (id !== old.id) return Promise.resolve(newDraft());
        reads += 1;
        if (!held) return Promise.resolve(now);
        return new Promise<InvoiceResource>((resolve, reject) => {
          waiting.push({ resolve, reject });
        });
      });
      // Bill the missed amount shows after a raise that is refused on a fully paid line.
      api.adjust = vi.fn(() =>
        Promise.reject(
          new InvoiceClientError(409, "INVOICE_LINE_FULLY_PAID", false),
        ),
      );
      const sent: unknown[][] = [];
      api[save.command] = vi.fn(async (...request: unknown[]) => {
        sent.push(request);
        await answer.give();
        return save.answer(old);
      });
      window.location.hash = `#/invoices/inv:${save.invoiceId}`;
      show({ invoices: api });
      await waitFor(() => {
        if (!buttons().includes(save.opens)) throw new Error("No page");
      });
      await settled();
      return {
        old,
        before: buttons(),
        sent,
        reads: () => `${String(reads)} read${reads === 1 ? "" : "s"}`,
        reading: () => waiting.length > 0,
        hold: () => {
          held = true;
        },
        /** The open reads and each later read get this Invoice; or the open reads fail. */
        settle: async (end: InvoiceResource | Error) => {
          if (!(end instanceof Error)) {
            now = end;
            held = false;
          }
          for (const one of waiting)
            if (end instanceof Error) one.reject(end);
            else one.resolve(end);
          waiting = [];
          await settled();
        },
        /** Presses the button in the window; fields that are open are filled in first. */
        press: async (next: Answer) => {
          answer = next;
          if (next === SAVED && !recorded) {
            recorded = true;
            now = save.after(old);
          }
          const dialog = screen.queryByRole("dialog");
          if (dialog === null) return;
          if (fieldsNow(dialog) === "open") {
            if (save.opens === "Adjust") {
              fireEvent.click(
                within(dialog).getByLabelText("Raise the amount"),
              );
              type("Amount", "12.50");
              type("What approves it", "Test message");
            }
            type("Reason", REASON);
          }
          if (buttonNow(dialog, save.send) === `${save.send} not there`)
            await press("Save Adjustment");
          await press(save.send);
        },
        /** One press beside the first one. */
        request: (index: number) => {
          const first = sent[0];
          const one = sent[index];
          if (first === undefined || one === undefined) return "not sent";
          const same = (left: unknown, right: unknown) =>
            JSON.stringify(left) === JSON.stringify(right);
          return `${same(one.at(-1), first.at(-1)) ? "the same key" : "another key"}, ${same(one.slice(0, 2), first.slice(0, 2)) ? "the same values" : "other values"}, ${save.command === "createWithItems" ? "no version" : `version ${String(one[2])}`}`;
        },
      };
    };
    const namesOf = (presses: Answer[]) =>
      presses.map(({ how }) => how).join(" and then ");

    it("TEST-FE-2965 (UX-45, DL-397) Adjust, Bill the missed amount and Void: after a press with no clear answer a later refusal says that it is not known, never that it was not saved, and turns the button off; no answer again, or a press that is never sent, keeps the button on; what was typed is locked, and every press sends the same key, values and version; a conflict after it says on the page that it is not known; an answer at a first press says what it said", async () => {
      for (const save of SAVES) {
        const { before } = await openInvoice(save);
        const refused = windowWith(REFUSED, save.open, "open");
        const again = windowWith(UNKNOWN, save.again, "locked");
        const notKnown = windowWith(NOT_KNOWN, save.notKnown, "locked");
        const changed = words(AS_IT_WAS, [SHOWN_AGAIN], before);
        const unclear = words(AS_IT_WAS, [PRESS_UNKNOWN, save.checkIt], before);
        const done = donePage(save, OWN, before);
        type Row = [presses: Answer[], wanted: string];
        const nothingUnknown: Row[] = [
          ...[...REFUSALS, NEVER_SENT].map((refusal): [Answer[], string] => [
            [refusal],
            refused,
          ]),
          [[CONFLICT], changed],
          [[STALE], changed],
          [[INVALID, CONFLICT], changed],
          [[SAVED], done],
        ];
        const oneUnclear: Row[] = [
          [[NO_ANSWER], again],
          [[NOT_READY], again],
          [[UNREADABLE], again],
          ...REFUSALS.map((refusal): [Answer[], string] => [
            [NO_ANSWER, refusal],
            notKnown,
          ]),
          [[NOT_READY, NO_RIGHT], notKnown],
          [[INVALID, NO_ANSWER, INVALID], notKnown],
          [[NO_ANSWER, NOT_READY], again],
          [[NO_ANSWER, NEVER_SENT], again],
          [[NO_ANSWER, NEVER_SENT, NO_RIGHT], notKnown],
          [[NO_ANSWER, CONFLICT], unclear],
          [[NO_ANSWER, STALE], unclear],
          [[NO_ANSWER, SAVED], done],
        ];
        if (save.command === "adjust") {
          // The key is looked up first, so this answer says that the first press was not saved.
          const paid = windowWith(
            PAID_IN_FULL,
            "Save Adjustment on, Bill the missed amount on",
            "open",
          );
          nothingUnknown.push([[LINE_PAID], paid]);
          oneUnclear.push([[NO_ANSWER, LINE_PAID], paid]);
        }
        for (const [presses, wanted] of [...nothingUnknown, ...oneUnclear]) {
          if (presses === oneUnclear[0]?.[0])
            report(`${save.name}, an answer with nothing unknown before it`);
          const where = `${save.name}, ${namesOf(presses)}`;
          const page = await openInvoice(save);
          await press(save.opens);
          for (const one of presses) await page.press(one);
          const shown = windowNow(save);
          check(where, wanted, shown === "no window" ? pageSays() : shown);
          const requests = new Set(page.sent.map((one) => JSON.stringify(one)));
          check(
            `${where}, what was sent`,
            `${String(presses.length)} time(s), 1 different request(s)`,
            `${String(page.sent.length)} time(s), ${String(requests.size)} different request(s)`,
          );
        }

        for (const presses of [[RUNNING], [NO_ANSWER, RUNNING]]) {
          const page = await openInvoice(save);
          await press(save.opens);
          for (const one of presses) await page.press(one);
          const dialog = screen.queryByRole("dialog");
          check(
            `${save.name}, ${namesOf(presses)}`,
            `${save.send} off, Cancel off, fields locked`,
            dialog === null
              ? "no window"
              : `${buttonNow(dialog, save.send)}, ${buttonNow(dialog, "Cancel")}, fields ${fieldsNow(dialog)}`,
          );
        }
        report(`${save.name}, no clear answer and what follows it`);
      }
    });

    it("TEST-FE-2967 (UX-42, UX-45, DL-397) Adjust, Bill the missed amount and Void: Cancel, Escape or a conflict after no clear answer takes the old Invoice away and reads it again; the page says that it is not known if the change was saved, also when that read fails, with Retry, or finds no Invoice; the focus stays on the page; Adjust and Bill the missed amount open again with the same values, locked, and the same key and version until a press is settled, and Void opens empty; after a refusal with nothing unknown before it nothing is read", async () => {
      const reading = words("no Invoice", [PRESS_UNKNOWN, LOADING], ["Back"]);
      const failed = words(
        "no Invoice",
        [PRESS_UNKNOWN, FAILED],
        ["Back", "Retry"],
      );
      const missing = words("no Invoice", [PRESS_UNKNOWN, NOT_FOUND], ["Back"]);

      for (const save of SAVES) {
        const fresh = windowWith(null, save.fresh, "open");
        const again = windowWith(UNKNOWN, save.again, "locked");
        const notKnown = windowWith(NOT_KNOWN, save.notKnown, "locked");
        const version =
          save.command === "createWithItems" ? "no version" : "version 1";
        const sameRequest = `the same key, the same values, ${version}`;
        // The charge id of a missed amount is new with each new key.
        const newRequest = `another key, ${save.command === "createWithItems" ? "other" : "the same"} values, ${version}`;
        const opensEmpty = async (where: string) => {
          await press(save.opens);
          check(where, fresh, windowNow(save));
          check(`${where}, the fields`, save.empty, valuesNow());
        };
        const opensLocked = async (where: string) => {
          await press(save.opens);
          check(where, again, windowNow(save));
          check(`${where}, the fields`, save.typed, valuesNow());
        };

        const cases: [
          presses: Answer[],
          how: "Cancel" | "Escape" | null,
          savedAtFirst: boolean,
        ][] = [
          [[NO_ANSWER], "Cancel", true],
          [[NO_ANSWER], "Escape", false],
          [[NO_ANSWER, NO_RIGHT], "Cancel", false],
          // A 409 closes the window by itself.
          [[NO_ANSWER, CONFLICT], null, false],
        ];
        for (const [presses, how, savedAtFirst] of cases) {
          const where = `${save.name}, ${namesOf(presses)}${how === null ? "" : `, then ${how}`}`;
          const page = await openInvoice(save, savedAtFirst);
          const sees = (moment: string, wanted: string) => {
            check(`${where}, ${moment}`, wanted, pageSays());
            check(`${where}, ${moment}, the focus`, "kept", focusState());
          };
          await press(save.opens);
          page.hold();
          for (const one of presses) await page.press(one);
          if (how !== null) await close(how);
          check(`${where}, the window`, "no window", windowNow(save));
          check(
            where,
            "2 reads of the Invoice",
            `${page.reads()} of the Invoice`,
          );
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
          const view = savedAtFirst ? save.latest(page.old) : page.old;
          const viewIs = savedAtFirst ? save.latestIs : AS_IT_WAS;
          const read = words(
            viewIs,
            [PRESS_UNKNOWN, save.checkIt],
            viewIs === VOID ? VOID_BUTTONS : page.before,
          );
          await page.settle(view);
          sees("the Invoice is read", read);
          check(
            `${where}, the times it was sent`,
            String(presses.length),
            String(page.sent.length),
          );

          if (save.command === "void") {
            // A void Invoice has no Void button.
            if (savedAtFirst) continue;
            await opensEmpty(`${where}, opened again`);
            await page.press(SAVED);
            check(
              `${where}, opened again, what was sent`,
              newRequest,
              page.request(presses.length),
            );
            check(
              `${where}, opened again and saved`,
              donePage(save, OWN, page.before),
              pageSays(),
            );
            continue;
          }

          // The window opens again: a refusal, Cancel, and then a press that goes through.
          await opensLocked(`${where}, opened again`);
          await page.press(NO_RIGHT);
          check(
            `${where}, opened again and then a 403`,
            notKnown,
            windowNow(save),
          );
          check(
            `${where}, opened again, what was sent`,
            sameRequest,
            page.request(presses.length),
          );
          await close("Cancel");
          sees("opened again, a 403 and Cancel", read);
          await opensLocked(`${where}, opened a third time`);
          await page.press(SAVED);
          check(
            `${where}, opened a third time, what was sent`,
            sameRequest,
            page.request(presses.length + 1),
          );
          // The server's kept answer can be old; the page shows the Invoice as it is now.
          check(
            `${where}, saved at last`,
            donePage(save, savedAtFirst ? BOTH : OWN, page.before),
            pageSays(),
          );
          if (save.command === "createWithItems") continue;

          // The first Adjustment is settled, so the next one is a new one.
          await opensEmpty(`${where}, saved at last and opened once more`);
          await page.press(SAVED);
          check(
            `${where}, saved at last and opened once more, what was sent`,
            `another key, the same values, version ${savedAtFirst ? "3" : "2"}`,
            page.request(presses.length + 2),
          );
        }

        // The person may no longer see this Invoice.
        const ends: [
          string,
          (old: InvoiceResource) => InvoiceResource | Error,
        ][] = [
          ["a 403", () => new InvoiceClientError(403, "FORBIDDEN", false)],
          ["a 404", () => new InvoiceClientError(404, "NOT_FOUND", false)],
          [
            "an Invoice of another Property",
            (old) => ({ ...old, property_id: "property-2" }),
          ],
        ];
        for (const [what, end] of ends) {
          const page = await openInvoice(save);
          await press(save.opens);
          await page.press(NO_ANSWER);
          page.hold();
          await close("Cancel");
          await page.settle(end(page.old));
          check(
            `${save.name}, no answer, then Cancel, and the read gets ${what}`,
            missing,
            pageSays(),
          );
        }

        report(`${save.name}, the page and the window after the press`);

        // Nothing is unknown: the page stays as it is, and the window opens empty.
        const plain = `${save.name}, a 422, then Cancel`;
        const page = await openInvoice(save);
        await press(save.opens);
        await page.press(INVALID);
        await close("Cancel");
        check(plain, "1 read of the Invoice", `${page.reads()} of the Invoice`);
        check(
          `${plain}, the page`,
          words(AS_IT_WAS, [], page.before),
          pageSays(),
        );
        await opensEmpty(`${plain}, opened again`);
        await page.press(SAVED);
        check(
          `${plain}, opened again, what was sent`,
          newRequest,
          page.request(1),
        );
        report(`${save.name}, a refusal with nothing unknown before it`);

        if (save.command === "adjust") {
          // These two answers say that the first press was not saved, so its key is not kept.
          const stale = await openInvoice(save);
          await press(save.opens);
          await stale.press(NO_ANSWER);
          await stale.settle(adjustedTo(stale.old, 2, 40000, [LATER]));
          await stale.press(STALE);
          check(
            "Adjust, no answer and then a 412",
            words(OTHER, [PRESS_UNKNOWN, CHECK_IT], stale.before),
            pageSays(),
          );
          await opensEmpty("Adjust, no answer and then a 412, opened again");
          await stale.press(SAVED);
          check(
            "Adjust, no answer and then a 412, opened again, what was sent",
            "another key, the same values, version 2",
            stale.request(2),
          );

          const where = `Adjust, ${namesOf([NO_ANSWER, LINE_PAID])}, then Cancel, opened again`;
          const paid = await openInvoice(save);
          await press(save.opens);
          await paid.press(NO_ANSWER);
          await paid.press(LINE_PAID);
          await close("Cancel");
          await opensEmpty(where);
          await paid.press(SAVED);
          check(`${where}, what was sent`, newRequest, paid.request(2));
          report("Adjust, the answers that settle the first press");
        }
      }
    });

    describe("Issue does the same as Void (DL-423)", () => {
      /** The Due Date chosen in the window; null leaves it to the Settings rule. */
      type Due = string | null;
      const RULE_DATE = "2026-11-01";
      const OTHER_DATE = "2026-11-05";
      const THIRD_DATE = "2026-11-12";
      const NEXT_DAY = "2026-10-26";
      const PASSED = "Choose a Due Date from today on.";
      const DRAFT = "the Draft";
      const ISSUED = "the issued Invoice";
      const ISSUED_ADJUSTED = "the issued Invoice that another person adjusted";
      const NO_OTHER_DATE = "no other Due Date";
      const dayOf = (due: string) => due.split("-").reverse().join("/");
      const issuedText = (due: Due) =>
        `Issued as INV260004. Due on ${dayOf(due ?? RULE_DATE)}.`;

      const issuedOne = (old: InvoiceResource, due: Due): InvoiceResource => ({
        ...old,
        status: "UNPAID",
        version: old.version + 1,
        invoice_date: TODAY,
        due_date: due ?? RULE_DATE,
        outstanding_balance: old.adjusted_total,
        lines: old.lines.map((line) => ({
          ...line,
          outstanding_balance: line.adjusted_amount,
        })),
      });

      /** The fields of the window, with the button of its calendar. */
      const issueFields = (dialog: Element) => {
        const controls = [
          ...dialog.querySelectorAll<HTMLInputElement | HTMLButtonElement>(
            "input, .ui-date-button",
          ),
        ];
        const locked = controls.filter(
          (control) =>
            control.disabled ||
            control.closest("fieldset[disabled]") !== null ||
            // A checkbox has no read-only state; this one keeps the focus.
            control.getAttribute("aria-disabled") === "true" ||
            (control instanceof HTMLInputElement &&
              control.type !== "checkbox" &&
              control.readOnly),
        ).length;
        return locked === 0
          ? "open"
          : locked === controls.length
            ? "locked"
            : "partly locked";
      };
      /** The open window: its message, its buttons, its fields and what is in them. */
      const issueWindow = () => {
        const dialog = screen.queryByRole("dialog");
        if (dialog === null) return "no window";
        const says = [...dialog.querySelectorAll('[role="alert"] p')]
          .map((entry) => `"${entry.textContent.trim()}"`)
          .join(" and ");
        const [other, ...typed] =
          dialog.querySelectorAll<HTMLInputElement>("input");
        const values =
          other?.checked === true
            ? `another Due Date ${typed.map((field) => `"${field.value}"`).join(", ")}`
            : NO_OTHER_DATE;
        return `${says === "" ? "no message" : says}, ${["Issue Invoice", "Cancel"].map((name) => buttonNow(dialog, name)).join(", ")}, fields ${issueFields(dialog)}, ${values}`;
      };
      const issueWith = (
        says: string | null,
        issue: "on" | "off",
        fields: "open" | "locked",
        values: string,
        cancel: "on" | "off" = "on",
      ) =>
        `${says === null ? "no message" : `"${says}"`}, Issue Invoice ${issue}, Cancel ${cancel}, fields ${fields}, ${values}`;

      const issuePage = (due: Due) => {
        const text = document.body.textContent;
        const which =
          document.getElementById("inv-status") === null
            ? "no Invoice"
            : document
                  .querySelector("h1")
                  ?.textContent.includes("INV260004") !== true
              ? DRAFT
              : text.includes(`Adjusted: ${LATER}`)
                ? ISSUED_ADJUSTED
                : ISSUED;
        return words(
          which,
          [...ON_PAGE, issuedText(due)]
            .filter((sentence) => text.includes(sentence))
            .sort((left, right) => text.indexOf(left) - text.indexOf(right)),
          buttons(),
        );
      };

      /** The buttons of this Invoice once it is issued. */
      const issuedButtons = async () => {
        cleanup();
        window.location.hash = "#/invoices/inv:inv-d1";
        show({
          invoices: invoiceApi(
            invoices().map((item) =>
              item.id === "inv-d1" ? issuedOne(item, null) : item,
            ),
          ),
        });
        await waitFor(() => {
          if (!buttons().includes("Adjust")) throw new Error("No page");
        });
        await settled();
        return buttons();
      };

      /**
       * The page of a Draft, with a server that issues it once and then gives that first result
       * again. Its reads can be held, and each press gets the answer of the test. `savedAtFirst`:
       * a press that gets no answer is saved.
       */
      const openDraft = async (due: Due, savedAtFirst = false) => {
        cleanup();
        const list = invoices();
        const draft = list.find((item) => item.id === "inv-d1");
        if (draft === undefined) throw new Error("No Draft");
        const api = invoiceApi(list);
        let now = draft;
        let result: InvoiceResource | null = null;
        let held = false;
        let reads = 0;
        let waiting: {
          resolve: (found: InvoiceResource) => void;
          reject: (reason: Error) => void;
        }[] = [];
        let answer = SAVED;
        api.get = vi.fn(() => {
          reads += 1;
          if (!held) return Promise.resolve(now);
          return new Promise<InvoiceResource>((resolve, reject) => {
            waiting.push({ resolve, reject });
          });
        });
        const sent: Parameters<InvoiceApi["issue"]>[] = [];
        api.issue = vi.fn(
          async (...request: Parameters<InvoiceApi["issue"]>) => {
            sent.push(request);
            const saves =
              answer === SAVED || (savedAtFirst && answer === NO_ANSWER);
            if (saves && result === null) {
              result = issuedOne(now, request[3]?.due_date ?? null);
              now = result;
            }
            await answer.give();
            return result ?? now;
          },
        );
        // The same reads each time, so that a new day alone reads nothing again.
        const reading = {
          customerApi: customerApi(),
          invoiceApi: api,
          invoiceDocumentApi: documentApi(),
          leaseApi: leaseApi(),
        };
        const pageOn = (today: string) => (
          <InvoicesPage
            active
            capabilities={null}
            language="en"
            propertyId="property-1"
            today={today}
            {...reading}
          />
        );
        window.location.hash = "#/invoices/inv:inv-d1";
        const { rerender } = render(pageOn(TODAY));
        await waitFor(() => {
          if (!buttons().includes("Issue Invoice")) throw new Error("No page");
        });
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
          /** Another person changes the Invoice on the server. */
          change: (next: (old: InvoiceResource) => InvoiceResource) => {
            now = next(now);
          },
          /** Midnight passes while the page is open. */
          nextDay: async () => {
            rerender(pageOn(NEXT_DAY));
            await settled();
          },
          /** The open reads end: they fail, they get this Invoice, or they get it as it is now. */
          settle: async (end?: InvoiceResource | Error) => {
            if (!(end instanceof Error)) held = false;
            for (const one of waiting)
              if (end instanceof Error) one.reject(end);
              else one.resolve(end ?? now);
            waiting = [];
            await settled();
          },
          /** Presses Issue Invoice in the window; fields that are open are filled in first. */
          press: async (next: Answer, chosen: Due = due) => {
            answer = next;
            const dialog = screen.queryByRole("dialog");
            if (dialog === null) return;
            if (issueFields(dialog) === "open") {
              const other = within(dialog).getByRole("checkbox");
              if ((other as HTMLInputElement).checked !== (chosen !== null))
                fireEvent.click(other);
              if (chosen !== null) {
                type("Due Date", dayOf(chosen));
                type("Why this date", REASON);
              }
            }
            await press("Issue Invoice");
          },
          /** One press beside the first one. */
          request: (index: number) => {
            const first = sent[0];
            const one = sent[index];
            if (first === undefined || one === undefined) return "not sent";
            const valuesOf = (request: typeof one) =>
              JSON.stringify([request[0], request[3]]);
            return `${one[2] === first[2] ? "the same key" : "another key"}, ${valuesOf(one) === valuesOf(first) ? "the same values" : "other values"}, version ${String(one[1])}`;
          },
        };
      };
      const SAME_REQUEST = "the same key, the same values, version 1";

      it("TEST-FE-2973 (UX-42, UX-45, DL-397) Issue, with and without another Due Date: after a press with no clear answer a later refusal says that it is not known, never that it was not saved, and turns the button off; what was chosen is locked, and every press in that window sends the same key, values and version, also when the chosen date has passed meanwhile; Cancel, Escape or a conflict then takes the old Draft away and reads it again, and the page says that it is not known if the change was saved, also when that read fails, with Retry, or finds no Invoice; the focus stays on the page, and the window opens empty with a new key; a save after no clear answer is read again; an answer at a first press says what it said", async () => {
        const after = await issuedButtons();
        const choices: [name: string, due: Due][] = [
          ["Issue", null],
          ["Issue with another Due Date", OTHER_DATE],
        ];
        for (const [name, due] of choices) {
          const { before } = await openDraft(due);
          const typed =
            due === null
              ? NO_OTHER_DATE
              : `another Due Date "${dayOf(due)}", "${REASON}"`;
          const fresh = issueWith(null, "on", "open", NO_OTHER_DATE);
          const refused = issueWith(REFUSED, "on", "open", typed);
          const again = issueWith(UNKNOWN, "on", "locked", typed);
          const notKnown = issueWith(NOT_KNOWN, "off", "locked", typed);
          const changed = words(DRAFT, [SHOWN_AGAIN], before);
          const unclear = words(DRAFT, [PRESS_UNKNOWN, CHECK_IT], before);
          const done = words(ISSUED, [issuedText(due)], after);

          type Row = [presses: Answer[], wanted: string];
          const nothingUnknown: Row[] = [
            ...[...REFUSALS, NEVER_SENT].map(
              (refusal): Row => [[refusal], refused],
            ),
            [[CONFLICT], changed],
            [[STALE], changed],
            [[INVALID, CONFLICT], changed],
            [[SAVED], done],
          ];
          const oneUnclear: Row[] = [
            [[NO_ANSWER], again],
            [[NOT_READY], again],
            [[UNREADABLE], again],
            ...REFUSALS.map((refusal): Row => [[NO_ANSWER, refusal], notKnown]),
            [[NOT_READY, NO_RIGHT], notKnown],
            [[INVALID, NO_ANSWER, INVALID], notKnown],
            [[NO_ANSWER, NOT_READY], again],
            [[NO_ANSWER, NEVER_SENT], again],
            [[NO_ANSWER, NEVER_SENT, NO_RIGHT], notKnown],
            [[NO_ANSWER, CONFLICT], unclear],
            [[NO_ANSWER, STALE], unclear],
            [[NO_ANSWER, SAVED], done],
          ];
          const tryRows = async (rows: Row[]) => {
            for (const [presses, wanted] of rows) {
              const where = `${name}, ${namesOf(presses)}`;
              const page = await openDraft(due);
              await press("Issue Invoice");
              for (const one of presses) await page.press(one);
              const shown = issueWindow();
              check(
                where,
                wanted,
                shown === "no window" ? issuePage(due) : shown,
              );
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

          // Nothing is unknown: the page stays as it is, and the window opens empty.
          const plain = `${name}, a 422, then Cancel`;
          const same = await openDraft(due);
          await press("Issue Invoice");
          await same.press(INVALID);
          await close("Cancel");
          check(plain, "1 read of the Invoice", same.reads());
          check(`${plain}, the page`, words(DRAFT, [], before), issuePage(due));
          await press("Issue Invoice");
          check(`${plain}, opened again`, fresh, issueWindow());
          await same.press(SAVED);
          check(
            `${plain}, opened again, what was sent`,
            "another key, the same values, version 1",
            same.request(1),
          );
          check(`${plain}, opened again and saved`, done, issuePage(due));
          check(
            `${plain}, opened again and saved, the reads`,
            "1 read of the Invoice",
            same.reads(),
          );
          report(`${name}, an answer with nothing unknown before it`);

          await tryRows(oneUnclear);
          for (const presses of [[RUNNING], [NO_ANSWER, RUNNING]]) {
            const page = await openDraft(due);
            await press("Issue Invoice");
            for (const one of presses) await page.press(one);
            check(
              `${name}, ${namesOf(presses)}`,
              issueWith(
                presses.length === 1 ? null : UNKNOWN,
                "off",
                "locked",
                typed,
                "off",
              ),
              issueWindow(),
            );
          }
          // The first press was saved, so another date can not be saved any more.
          const other = await openDraft(due, true);
          await press("Issue Invoice");
          await other.press(NO_ANSWER);
          await other.press(SAVED, THIRD_DATE);
          check(
            `${name}, saved with no answer, then another date is tried in the same window, what was sent`,
            SAME_REQUEST,
            other.request(1),
          );
          report(`${name}, no clear answer and what follows it`);

          const reading = words(
            "no Invoice",
            [PRESS_UNKNOWN, LOADING],
            ["Back"],
          );
          const failed = words(
            "no Invoice",
            [PRESS_UNKNOWN, FAILED],
            ["Back", "Retry"],
          );
          const cases: [
            presses: Answer[],
            how: "Cancel" | "Escape" | null,
            server: "saved" | "not saved" | "changed by another person",
          ][] = [
            [[NO_ANSWER], "Cancel", "saved"],
            [[NO_ANSWER], "Escape", "not saved"],
            [[NO_ANSWER, NO_RIGHT], "Cancel", "not saved"],
            // A conflict closes the window by itself.
            [[NO_ANSWER, CONFLICT], null, "saved"],
            [[NO_ANSWER, STALE], null, "changed by another person"],
          ];
          for (const [presses, how, server] of cases) {
            const where = `${name}, ${namesOf(presses)}${how === null ? "" : `, then ${how}`} (${server})`;
            const page = await openDraft(due, server === "saved");
            const sees = (moment: string, wanted: string) => {
              check(`${where}, ${moment}`, wanted, issuePage(due));
              check(`${where}, ${moment}, the focus`, "kept", focusState());
            };
            await press("Issue Invoice");
            page.hold();
            if (server === "changed by another person")
              page.change((old) => ({ ...old, version: 2 }));
            for (const one of presses) await page.press(one);
            if (how !== null) await close(how);
            check(`${where}, the window`, "no window", issueWindow());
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
            sees(
              "the Invoice is read",
              server === "saved"
                ? words(ISSUED, [PRESS_UNKNOWN, CHECK_IT], after)
                : unclear,
            );
            check(
              `${where}, the times it was sent`,
              String(presses.length),
              String(page.sent.length),
            );
            // An issued Invoice has no Issue Invoice button.
            if (server === "saved") continue;
            await press("Issue Invoice");
            check(`${where}, opened again`, fresh, issueWindow());
            await page.press(SAVED);
            check(
              `${where}, opened again, what was sent`,
              `another key, the same values, version ${server === "not saved" ? "1" : "2"}`,
              page.request(presses.length),
            );
            check(`${where}, opened again and saved`, done, issuePage(due));
          }

          // The person may no longer see this Invoice.
          const ends: [
            string,
            (old: InvoiceResource) => InvoiceResource | Error,
          ][] = [
            ["a 403", () => new InvoiceClientError(403, "FORBIDDEN", false)],
            ["a 404", () => new InvoiceClientError(404, "NOT_FOUND", false)],
            [
              "an Invoice of another Property",
              (old) => ({ ...old, property_id: "property-2" }),
            ],
          ];
          for (const [what, end] of ends) {
            const page = await openDraft(due);
            await press("Issue Invoice");
            await page.press(NO_ANSWER);
            page.hold();
            await close("Cancel");
            const [draft] = invoices().filter((item) => item.id === "inv-d1");
            if (draft === undefined) throw new Error("No Draft");
            await page.settle(end(draft));
            check(
              `${name}, no answer, then Cancel, and the read gets ${what}`,
              words("no Invoice", [PRESS_UNKNOWN, NOT_FOUND], ["Back"]),
              issuePage(due),
            );
          }
          report(`${name}, the page and the window after the press`);

          // The first press was saved, and then another person adjusted the Invoice. The server
          // gives the first result again, which is older than the Invoice is now.
          const saved = `${name}, no answer and then saved`;
          const page = await openDraft(due, true);
          const sees = (moment: string, wanted: string) => {
            check(`${saved}, ${moment}`, wanted, issuePage(due));
            check(`${saved}, ${moment}, the focus`, "kept", focusState());
          };
          const savedReading = words(
            "no Invoice",
            [issuedText(due), LOADING],
            ["Back"],
          );
          const savedFailed = words(
            "no Invoice",
            [issuedText(due), FAILED],
            ["Back", "Retry"],
          );
          await press("Issue Invoice");
          await page.press(NO_ANSWER);
          page.change((old) => adjustedTo(old, 3, 1000, [LATER]));
          page.hold();
          await page.press(SAVED);
          check(saved, "2 reads of the Invoice", page.reads());
          sees("the read runs", savedReading);
          if (page.reading()) {
            await page.settle(new Error("offline"));
            sees("the read fails", savedFailed);
            await press("Retry");
            sees("the read fails, and Retry runs", savedReading);
          }
          await page.settle();
          sees(
            "the Invoice is read",
            words(ISSUED_ADJUSTED, [issuedText(due)], after),
          );
          report(`${name}, a save after no clear answer`);
        }

        // Midnight passes, so the chosen Due Date is not from today on any more.
        const today = `another Due Date "${dayOf(TODAY)}", "${REASON}"`;
        const refusedDate = () =>
          document.body.textContent.includes(PASSED)
            ? "the date refused"
            : "the date not refused";
        const first = "Issue due today, a 422, then the day changes";
        const plain = await openDraft(TODAY);
        await press("Issue Invoice");
        await plain.press(INVALID);
        await plain.nextDay();
        await plain.press(SAVED);
        check(
          first,
          "sent 1 time(s), the date refused",
          `sent ${String(plain.sent.length)} time(s), ${refusedDate()}`,
        );
        report("A date that has passed, with nothing unknown before it");
        for (const [next, wanted] of [
          [NO_RIGHT, issueWith(NOT_KNOWN, "off", "locked", today)],
          [NOT_READY, issueWith(UNKNOWN, "on", "locked", today)],
          [SAVED, words(ISSUED, [issuedText(TODAY)], after)],
        ] as const) {
          const where = `Issue due today, no answer, then the day changes, and then ${next.how}`;
          const page = await openDraft(TODAY);
          await press("Issue Invoice");
          await page.press(NO_ANSWER);
          await page.nextDay();
          await page.press(next);
          const shown = issueWindow();
          check(
            where,
            wanted,
            shown === "no window" ? issuePage(TODAY) : shown,
          );
          check(
            `${where}, what was sent`,
            `${SAME_REQUEST}, the date not refused`,
            `${page.request(1)}, ${refusedDate()}`,
          );
        }
        report("A locked date that has passed");
      });

      it("TEST-FE-2977 (UX-42) Issue: the focus stays in the checkbox, the Due Date box or the reason box while a press runs and after a refusal; while it runs the checkbox does not change, the calendar button is off and nothing is sent again", async () => {
        const NAMES = {
          "the checkbox": "Choose another Due Date",
          "the Due Date box": "Due Date",
          "the reason box": "Why this date",
        };
        type Box = keyof typeof NAMES;
        const boxOf = (name: Box) =>
          within(screen.getByRole("dialog")).queryByLabelText(NAMES[name]);
        /** A browser takes the focus from a box that goes off; this test page does not. */
        const dropFocus = () => {
          const place = document.activeElement;
          if (!(place instanceof HTMLElement) || !place.matches(":disabled"))
            return;
          // `blur` may do nothing on a box that is off, so the focus goes over a button that goes.
          const helper = document.createElement("button");
          document.body.append(helper);
          act(() => {
            helper.focus();
            helper.remove();
          });
        };
        const focusIn = () => {
          const place = document.activeElement;
          if (place === null || place === document.body)
            return "the focus lost";
          const name = (Object.keys(NAMES) as Box[]).find(
            (one) => boxOf(one) === place,
          );
          return `the focus in ${name ?? "another place"}`;
        };

        const cases: [from: Box, due: Due][] = [
          ["the Due Date box", OTHER_DATE],
          ["the checkbox", null],
          ["the checkbox", OTHER_DATE],
          ["the reason box", OTHER_DATE],
        ];
        for (const [from, due] of cases) {
          const where = `Issue, sent from ${from}${from === "the checkbox" ? (due === null ? ", not ticked" : ", ticked") : ""}`;
          const typed =
            due === null
              ? NO_OTHER_DATE
              : `another Due Date "${dayOf(due)}", "${REASON}"`;
          const page = await openDraft(due);
          let refuse: (reason: Error) => void = () => undefined;
          // No window is open yet, so this sets the answer and sends nothing.
          await page.press({
            how: "a press that runs until it is refused",
            give: () =>
              new Promise<void>((_, reject) => {
                refuse = reject;
              }),
          });
          await press("Issue Invoice");
          if (due !== null) {
            fireEvent.click(box(boxOf("the checkbox")));
            type("Due Date", dayOf(due));
            type("Why this date", REASON);
          }
          act(() => {
            box(boxOf(from)).focus();
          });
          check(
            `${where}, before the press`,
            `the focus in ${from}`,
            focusIn(),
          );

          // Enter in a box sends the form.
          const form = box(screen.getByRole("dialog").querySelector("form"));
          fireEvent.submit(form);
          await settled();
          dropFocus();
          check(`${where}, the press runs`, `the focus in ${from}`, focusIn());
          const running = issueWith(null, "off", "locked", typed, "off");
          check(`${where}, the press runs, the window`, running, issueWindow());
          const calendar = form.querySelector(".ui-date-button");
          check(
            `${where}, the press runs, the calendar button`,
            due === null ? "not there" : "off",
            calendar instanceof HTMLButtonElement
              ? calendar.disabled
                ? "off"
                : "on"
              : "not there",
          );
          // A press by a person: unlike `fireEvent.click`, it does nothing on a box that is off.
          act(() => {
            box(boxOf("the checkbox")).click();
          });
          fireEvent.submit(form);
          await settled();
          check(
            `${where}, the press runs, then the checkbox and Enter`,
            running,
            issueWindow(),
          );
          check(
            `${where}, the times it was sent`,
            "1",
            String(page.sent.length),
          );

          refuse(new InvoiceClientError(422, "VALIDATION_ERROR", false));
          await settled();
          dropFocus();
          check(`${where}, then a 422`, `the focus in ${from}`, focusIn());
          check(
            `${where}, then a 422, the window`,
            issueWith(REFUSED, "on", "open", typed),
            issueWindow(),
          );
        }
        report("The focus in Issue Invoice");
      });
    });

    describe("Delete Draft after no clear answer and after a 404 (DL-425)", () => {
      const DEL_UNKNOWN =
        "We could not tell if the Draft was deleted. Press Delete Draft again, or press Cancel and check if it is still there.";
      const DEL_GONE =
        "This Draft is not there any more, or you may not see it.";
      const DEL_KEPT =
        "This Draft is used by another record, or the app made it by itself, so it cannot be deleted. Make it Void instead.";
      const SAYS = [...ON_PAGE, DEL_UNKNOWN, DEL_GONE, DEL_KEPT];
      const LIST =
        "the list of Invoices without the Draft, no message, no word that it was deleted";

      /** What the server has when it answers; `which` is that Invoice in words, null for none. */
      interface Server {
        is: string;
        which: string | null;
        now: (old: InvoiceResource) => InvoiceResource | null;
      }
      const THERE: Server = {
        is: "the Draft is there",
        which: "the Draft",
        now: (old) => old,
      };
      const CHANGED: Server = {
        is: "another person changed the Draft",
        which: "the Draft as another person changed it",
        now: (old) => ({
          ...old,
          version: 2,
          original_total: usd(1700),
          adjusted_total: usd(1700),
        }),
      };
      const ISSUED: Server = {
        is: "another person issued it",
        which: "the issued Invoice",
        now: (old) => ({
          ...old,
          status: "UNPAID",
          version: 2,
          invoice_date: TODAY,
          due_date: "2026-11-01",
          outstanding_balance: old.adjusted_total,
        }),
      };
      const VOIDED_BY_OTHER: Server = {
        is: "another person made it void",
        which: VOID,
        now: voidedOne,
      };
      const GONE: Server = {
        is: "the Draft is gone",
        which: null,
        now: () => null,
      };

      /** A press; `look` is how the read that follows its 404 ends. */
      interface DeletePress extends Answer {
        look?: Answer;
      }
      const NO_SIGN_IN = error("a 401", 401, "UNAUTHENTICATED");
      const OTHER_REFUSALS = [
        NO_RIGHT,
        NO_SIGN_IN,
        error("a 400", 400, "BAD_REQUEST"),
      ];
      const NOT_THERE = error("a 404", 404, "NOT_FOUND");
      const LOOKED: DeletePress = {
        ...NOT_THERE,
        how: "a 404 and a look",
        look: SAVED,
      };
      const failedLook = (look: Answer): DeletePress => ({
        ...NOT_THERE,
        how: `a 404 and a look that gets ${look.how}`,
        look,
      });

      const deleteWindow = () => {
        const dialog = screen.queryByRole("dialog");
        if (dialog === null) return "no window";
        const says = [...dialog.querySelectorAll('[role="alert"] p')]
          .map((entry) => `"${entry.textContent.trim()}"`)
          .join(" and ");
        const more = ["Void instead", "Close"]
          .map((name) => buttonNow(dialog, name))
          .filter((one) => !one.endsWith("not there"));
        return [
          says === "" ? "no message" : says,
          buttonNow(dialog, "Delete Draft"),
          buttonNow(dialog, "Cancel"),
          ...more,
        ].join(", ");
      };
      const deleteWith = (
        says: string | null,
        send: "on" | "off",
        cancel: "on" | "off" = "on",
      ) =>
        `${says === null ? "no message" : `"${says}"`}, Delete Draft ${send}, Cancel ${cancel}`;

      const deletePage = () => {
        const text = document.body.textContent;
        const says = SAYS.filter((sentence) => text.includes(sentence)).sort(
          (left, right) => text.indexOf(left) - text.indexOf(right),
        );
        if (window.location.hash === "#/invoices") {
          const row = document.querySelector(
            'a[href="#/invoices/inv%3Ainv-d1"]',
          );
          return `the list of Invoices ${row === null ? "without" : "with"} the Draft, ${says.map((one) => `"${one}"`).join(" and ") || "no message"}, ${/delet/i.test(text) ? "a" : "no"} word that it was deleted`;
        }
        const which =
          document.getElementById("inv-status") === null
            ? "no Invoice"
            : text.includes(`Voided: ${REASON}`)
              ? VOID
              : document
                    .querySelector("h1")
                    ?.textContent.includes("INV260004") === true
                ? ISSUED.which
                : text.includes("$17.00")
                  ? CHANGED.which
                  : THERE.which;
        return words(which ?? "no Invoice", says, buttons());
      };
      /** The open window, or the page when none is open. */
      const deleteNow = () => {
        const shown = deleteWindow();
        return shown === "no window" ? deletePage() : shown;
      };
      const messageFocus = () => {
        const place = document.activeElement;
        if (place === null || focusState() === "lost") return "lost";
        return place.getAttribute("tabindex") === "-1" &&
          SAYS.some((sentence) => place.textContent.includes(sentence))
          ? "on the message"
          : "not on the message";
      };

      /** As `check`, with the start of the long sentences of Delete Draft. */
      const checkSays = (where: string, wanted: string, found: string) => {
        const short = (text: string) =>
          [DEL_UNKNOWN, DEL_KEPT].reduce(
            (now, sentence) =>
              now.split(`"${sentence}"`).join(`"${sentence.slice(0, 55)}…"`),
            text,
          );
        check(where, short(wanted), short(found));
      };

      /** The buttons on the page of this Invoice as the server has it. */
      const buttonsWith = async (server: Server) => {
        cleanup();
        window.location.hash = "#/invoices/inv:inv-d1";
        show({
          invoices: invoiceApi(
            invoices().map((item) =>
              item.id === "inv-d1" ? (server.now(item) ?? item) : item,
            ),
          ),
        });
        await waitFor(() => {
          if (document.getElementById("inv-status") === null)
            throw new Error("No page");
        });
        await settled();
        return buttons();
      };

      /**
       * The page of a Draft, with a server that deletes it once and does not find it after that.
       * The list, the reads and the answers all come from what the server has.
       */
      const openDraft = async () => {
        cleanup();
        const list = invoices();
        const draft = list.find((item) => item.id === "inv-d1");
        if (draft === undefined) throw new Error("No Draft");
        const server: { now: InvoiceResource | null } = { now: draft };
        const api = invoiceApi(list);
        let held = false;
        let reads = 0;
        let look: Answer | undefined;
        let waiting: {
          resolve: (found: InvoiceResource) => void;
          reject: (reason: Error) => void;
        }[] = [];
        let answer: Answer = SAVED;
        const notFound = () => new InvoiceClientError(404, "NOT_FOUND", false);
        const read = () =>
          server.now === null
            ? Promise.reject(notFound())
            : Promise.resolve(server.now);
        api.list = vi.fn(() =>
          Promise.resolve({
            items: list.flatMap((item) =>
              item.id !== draft.id
                ? [item]
                : server.now === null
                  ? []
                  : [server.now],
            ),
            next_cursor: null,
            capabilities: ["invoices.read"],
          }),
        );
        api.get = vi.fn(async () => {
          reads += 1;
          if (look !== undefined) {
            const ends = look;
            look = undefined;
            await ends.give();
            return read();
          }
          if (!held) return read();
          return new Promise<InvoiceResource>((resolve, reject) => {
            waiting.push({ resolve, reject });
          });
        });
        const sent: Parameters<InvoiceApi["deleteDraft"]>[] = [];
        api.deleteDraft = vi.fn(
          async (...request: Parameters<InvoiceApi["deleteDraft"]>) => {
            sent.push(request);
            await answer.give();
            if (server.now === null) throw notFound();
            server.now = null;
          },
        );
        window.location.hash = "#/invoices/inv:inv-d1";
        show({ invoices: api });
        await waitFor(() => {
          if (!buttons().includes("Delete Draft")) throw new Error("No page");
        });
        await settled();
        return {
          reads: () =>
            `${String(reads)} read${reads === 1 ? "" : "s"} of the Invoice`,
          reading: () => waiting.length > 0,
          hold: () => {
            held = true;
          },
          change: (to: Server) => {
            server.now = to.now(draft);
          },
          /** The open reads end: they fail, or they get this Invoice, or what the server has. */
          settle: async (end?: InvoiceResource | Error) => {
            if (!(end instanceof Error)) held = false;
            for (const one of waiting) {
              const found = end ?? server.now ?? notFound();
              if (found instanceof Error) one.reject(found);
              else one.resolve(found);
            }
            waiting = [];
            await settled();
          },
          /** Presses Delete Draft in the window. */
          press: async (next: DeletePress) => {
            answer = next;
            if (screen.queryByRole("dialog") === null) return;
            look = next.look;
            await press("Delete Draft");
            await settled();
          },
          sent: () =>
            `${String(sent.length)} time(s), ${[...new Set(sent.map(([id, version]) => `${id} version ${String(version)}`))].join(" and ")}`,
          lastSent: () => {
            const last = sent.at(-1);
            return last === undefined
              ? "not sent"
              : `time ${String(sent.length)}, ${last[0]} version ${String(last[1])}`;
          },
        };
      };

      it("TEST-FE-2975 (UX-42, UX-45, DL-395) Delete Draft: after a press with no clear answer the button stays on, and a later refusal says that it is not known, never that it was not saved, and turns the button off; after a 404 the app reads the Invoice first: a Draft that is there was not deleted, one that changed is shown as it is now, one that is not found opens the list with no word that it was deleted, and a read that fails says that it is not known; Cancel, Escape or a conflict after no clear answer takes the old Draft away and reads it again, and the page says that it is not known, also when that read fails, with Retry, or that the Draft is not there any more; the focus stays on the message, and the window opens empty; an answer at a first press says what it said", async () => {
        const shown = new Map<Server, string[]>();
        for (const server of [THERE, CHANGED, ISSUED, VOIDED_BY_OTHER])
          shown.set(server, await buttonsWith(server));
        const pageOf = (server: Server, says: string[]) =>
          words(server.which ?? "no Invoice", says, shown.get(server) ?? []);
        const fresh = deleteWith(null, "on");
        const refused = deleteWith(REFUSED, "on");
        const unknown = deleteWith(DEL_UNKNOWN, "on");
        const notKnown = deleteWith(NOT_KNOWN, "off");
        const keptWindow = `"${DEL_KEPT}", Delete Draft not there, Cancel not there, Void instead on, Close on`;
        const changed = (server: Server) => pageOf(server, [SHOWN_AGAIN]);
        const unclear = (server: Server) =>
          pageOf(server, [PRESS_UNKNOWN, CHECK_IT]);
        const nameOf = (presses: DeletePress[], server: Server, how = "") =>
          `Delete Draft, ${namesOf(presses) || "no press"}${how}${server === THERE ? "" : ` (${server.is})`}`;

        type Row = [presses: DeletePress[], wanted: string, server?: Server];
        const tryRows = async (rows: Row[]) => {
          for (const [presses, wanted, server = THERE] of rows) {
            const where = nameOf(presses, server);
            const page = await openDraft();
            page.change(server);
            await press("Delete Draft");
            for (const one of presses) await page.press(one);
            checkSays(where, wanted, deleteNow());
            check(
              `${where}, what was sent`,
              `${String(presses.length)} time(s), inv-d1 version 1`,
              page.sent(),
            );
            const looks = presses.filter((one) => one.look !== undefined);
            if (looks.length === 0) continue;
            // The first read, each look, and one more when the page shows the Invoice again.
            const reads =
              1 + looks.length + (wanted.includes("buttons:") ? 1 : 0);
            check(
              `${where}, the reads`,
              `${String(reads)} reads of the Invoice`,
              page.reads(),
            );
          }
        };
        /** The page did not change and says nothing, and the window opens empty again. */
        const staysPlain = async (
          presses: DeletePress[],
          button: "Cancel" | "Close",
        ) => {
          const where = nameOf(presses, THERE, `, then ${button}`);
          const page = await openDraft();
          await press("Delete Draft");
          for (const one of presses) await page.press(one);
          await press(button);
          check(where, "1 read of the Invoice", page.reads());
          checkSays(`${where}, the page`, pageOf(THERE, []), deleteNow());
          await press("Delete Draft");
          checkSays(`${where}, opened again`, fresh, deleteNow());
          await page.press(SAVED);
          checkSays(`${where}, opened again and deleted`, LIST, deleteNow());
          check(
            `${where}, opened again, what was sent`,
            `${String(presses.length + 1)} time(s), inv-d1 version 1`,
            page.sent(),
          );
        };

        // These answers say today what they must say.
        await tryRows([
          [[SAVED], LIST],
          [[NOT_THERE], LIST, GONE],
          ...[...OTHER_REFUSALS, NEVER_SENT].map(
            (one): Row => [[one], refused],
          ),
          [[NO_RIGHT, SAVED], LIST],
          [[INVALID], keptWindow],
          [[CONFLICT], changed(THERE)],
          [[STALE], changed(CHANGED), CHANGED],
          [[STALE], changed(ISSUED), ISSUED],
          [[STALE], changed(VOIDED_BY_OTHER), VOIDED_BY_OTHER],
          [[NO_RIGHT, CONFLICT], changed(THERE)],
          [[RUNNING], deleteWith(null, "off", "off")],
        ]);
        await staysPlain([], "Cancel");
        await staysPlain([NO_RIGHT], "Cancel");
        await staysPlain([INVALID], "Close");
        const stale = await openDraft();
        stale.change(CHANGED);
        await press("Delete Draft");
        stale.hold();
        await stale.press(STALE);
        for (const moment of ["the read runs", "the Invoice is read"]) {
          check(
            `Delete Draft, a 412, ${moment}, the focus`,
            "on the message",
            messageFocus(),
          );
          await stale.settle();
        }
        report("Delete Draft, an answer at a first press that stays as it is");

        await tryRows([
          ...OTHER_REFUSALS.map((one): Row => [[NO_ANSWER, one], notKnown]),
          [[NOT_READY, NO_RIGHT], notKnown],
          [[NO_RIGHT, NO_ANSWER, NO_RIGHT], notKnown],
          [[NO_ANSWER, NEVER_SENT, NO_RIGHT], notKnown],
          [[NO_ANSWER], unknown],
          [[NOT_READY], unknown],
          [[UNREADABLE], unknown],
          [[NO_ANSWER, NOT_READY], unknown],
          [[NO_ANSWER, NEVER_SENT], unknown],
          [[NO_ANSWER, RUNNING], deleteWith(DEL_UNKNOWN, "off", "off")],
          [[NO_ANSWER, CONFLICT], unclear(THERE)],
          [[NO_ANSWER, STALE], unclear(CHANGED), CHANGED],
          // The Draft is still there, so nothing is unknown any more.
          [[NO_ANSWER, INVALID], keptWindow],
          [[NO_ANSWER, SAVED], LIST],
        ]);
        await staysPlain([NO_ANSWER, INVALID], "Close");
        report("Delete Draft, no clear answer and what follows it");

        const found: [server: Server, first: string, later: string][] = [
          [THERE, refused, notKnown],
          [CHANGED, changed(CHANGED), unclear(CHANGED)],
          [ISSUED, changed(ISSUED), unclear(ISSUED)],
          [VOIDED_BY_OTHER, changed(VOIDED_BY_OTHER), unclear(VOIDED_BY_OTHER)],
          [GONE, LIST, LIST],
        ];
        for (const [server, first, later] of found)
          await tryRows([
            [[LOOKED], first, server],
            [[NO_ANSWER, LOOKED], later, server],
          ]);
        report("Delete Draft, a 404 and what the look finds");

        for (const look of [
          NO_ANSWER,
          NOT_READY,
          UNREADABLE,
          NO_RIGHT,
          NO_SIGN_IN,
        ])
          await tryRows([
            [[failedLook(look)], unknown],
            [[NO_ANSWER, failedLook(look)], unknown],
          ]);
        // A look that failed leaves the press unknown, also when a later one works.
        for (const [server, , later] of found)
          await tryRows([[[failedLook(NOT_READY), LOOKED], later, server]]);
        await tryRows([
          [[failedLook(NOT_READY), NO_RIGHT], notKnown],
          [[failedLook(NOT_READY), STALE], unclear(CHANGED), CHANGED],
          [[failedLook(NOT_READY), SAVED], LIST],
        ]);
        report("Delete Draft, a 404 and a look that fails");

        for (const before of [[], [NO_ANSWER]]) {
          const where = `${nameOf([...before, NOT_THERE], THERE)}, the look runs`;
          const running = deleteWith(
            before.length === 0 ? null : DEL_UNKNOWN,
            "off",
            "off",
          );
          const page = await openDraft();
          await press("Delete Draft");
          for (const one of before) await page.press(one);
          page.hold();
          await page.press(NOT_THERE);
          checkSays(where, running, deleteNow());
          check(where, "2 reads of the Invoice", page.reads());
          await close("Escape");
          await close("Cancel");
          checkSays(`${where}, then Escape and Cancel`, running, deleteNow());
          await page.settle();
          checkSays(
            `${where}, and then finds the Draft`,
            before.length === 0 ? refused : notKnown,
            deleteNow(),
          );
          check(
            `${where}, what was sent`,
            `${String(before.length + 1)} time(s), inv-d1 version 1`,
            page.sent(),
          );
        }
        report("Delete Draft, a 404 and a look that runs");

        const reading = words("no Invoice", [PRESS_UNKNOWN, LOADING], ["Back"]);
        const failed = words(
          "no Invoice",
          [PRESS_UNKNOWN, FAILED],
          ["Back", "Retry"],
        );
        const gone = words("no Invoice", [DEL_GONE], ["Back"]);
        const cases: [
          presses: DeletePress[],
          how: "Cancel" | "Escape" | null,
          server: Server,
        ][] = [
          [[NO_ANSWER], "Cancel", THERE],
          [[NO_ANSWER], "Escape", GONE],
          [[NO_ANSWER, NO_RIGHT], "Cancel", GONE],
          [[NO_ANSWER, LOOKED], "Cancel", THERE],
          [[failedLook(NOT_READY)], "Escape", THERE],
          [[failedLook(NOT_READY)], "Cancel", GONE],
          // A conflict closes the window by itself.
          [[NO_ANSWER, CONFLICT], null, THERE],
          [[NO_ANSWER, CONFLICT], null, GONE],
          [[NO_ANSWER, STALE], null, CHANGED],
          [[NO_ANSWER, STALE], null, ISSUED],
          [[NO_ANSWER, LOOKED], null, VOIDED_BY_OTHER],
        ];
        for (const [presses, how, server] of cases) {
          const where = nameOf(
            presses,
            server,
            how === null ? "" : `, then ${how}`,
          );
          const page = await openDraft();
          const sees = (moment: string, wanted: string) => {
            checkSays(`${where}, ${moment}`, wanted, deleteNow());
            check(
              `${where}, ${moment}, the focus`,
              "on the message",
              messageFocus(),
            );
          };
          page.change(server);
          await press("Delete Draft");
          page.hold();
          for (const one of presses) await page.press(one);
          if (how !== null) await close(how);
          const looks = presses.filter((one) => one.look !== undefined).length;
          check(
            where,
            `${String(2 + looks)} reads of the Invoice`,
            page.reads(),
          );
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
          sees("the read ends", server === GONE ? gone : unclear(server));
          check(
            `${where}, what was sent`,
            `${String(presses.length)} time(s), inv-d1 version 1`,
            page.sent(),
          );
          if (server !== THERE && server !== CHANGED) continue;
          await press("Delete Draft");
          checkSays(`${where}, opened again`, fresh, deleteNow());
          await page.press(SAVED);
          check(
            `${where}, opened again, what was sent`,
            `time ${String(presses.length + 1)}, inv-d1 version ${server === THERE ? "1" : "2"}`,
            page.lastSent(),
          );
          checkSays(`${where}, opened again and deleted`, LIST, deleteNow());
        }

        // The person may no longer see this Invoice.
        const [draft] = invoices().filter((item) => item.id === "inv-d1");
        if (draft === undefined) throw new Error("No Draft");
        for (const [what, end] of [
          ["a 403", new InvoiceClientError(403, "FORBIDDEN", false)],
          [
            "an Invoice of another Property",
            { ...draft, property_id: "property-2" },
          ],
        ] as const) {
          const page = await openDraft();
          await press("Delete Draft");
          await page.press(NO_ANSWER);
          page.hold();
          await close("Cancel");
          await page.settle(end);
          checkSays(
            `Delete Draft, no answer, then Cancel, and the read gets ${what}`,
            gone,
            deleteNow(),
          );
        }
        report("Delete Draft, the page after no clear answer");
      });
    });
  });

  it("TEST-FE-2987 (UX-45) the Customer card beside an Invoice is read again after a saved Issue, Adjust or Void, also when a press with no clear answer came before it, and shows no old amount meanwhile; it says when its own read fails, and an old answer that comes late changes nothing; after a refusal that changed nothing it is not read again", async () => {
    const READING = "Reading…";
    const NOT_READ_NOW = "Could not be read now.";
    const PHONE = "012 000 118";
    /** What the server has about the Customer. */
    interface Amounts {
      credit: number;
      owed: number;
      due: number;
    }
    const BEFORE: Amounts = { credit: 2500, owed: 45000, due: 11 };
    /** Each save: the amounts after it, and the Invoice that the server sends with a new version. */
    const SAVED: Record<
      "Issue Invoice" | "Adjust" | "Void",
      { amounts: Amounts; saved: (old: InvoiceResource) => InvoiceResource }
    > = {
      // The Draft of $15.00 is owed now.
      "Issue Invoice": {
        amounts: { ...BEFORE, owed: 46500 },
        saved: (old) => ({
          ...old,
          status: "UNPAID",
          version: 2,
          invoice_date: TODAY,
          due_date: "2026-11-01",
          outstanding_balance: old.adjusted_total,
        }),
      },
      // The Invoice of $450.00 is $50.00 lower.
      Adjust: {
        amounts: { ...BEFORE, owed: 40000 },
        saved: (old) => ({
          ...old,
          version: 2,
          adjusted_total: usd(40000),
          outstanding_balance: usd(40000),
        }),
      },
      // Nothing is owed on the Invoice any more, and it no longer counts for "Paid on time".
      Void: {
        amounts: { ...BEFORE, owed: 0, due: 10 },
        saved: (old) => ({
          ...old,
          status: "VOID",
          version: 2,
          outstanding_balance: usd(0),
          void_event: {
            reason: "Test reason",
            occurred_at: "2026-10-25T03:00:00Z",
          },
        }),
      },
    };
    type SaveName = keyof typeof SAVED;

    interface Waiting {
      answer: () => void;
      fail: () => void;
    }
    /** These reads end. */
    const finish = async (reads: Waiting[], end: keyof Waiting) => {
      for (const one of reads.splice(0)) one[end]();
      await settled();
    };

    /** The page of one Invoice with the Customer card, on a server whose reads can be held. */
    const open = async (name: SaveName, cardHeld = false) => {
      cleanup();
      const dialog = DIALOGS.find((one) => one.name === name);
      const list = invoices();
      const old = list.find((item) => item.id === dialog?.invoiceId);
      if (dialog === undefined || old === undefined)
        throw new Error("No Invoice");
      const after = SAVED[name];
      let invoiceNow = old;
      let amounts = BEFORE;
      const held = { invoice: false, card: cardHeld };
      const invoiceReads: Waiting[] = [];
      const cardReads: Waiting[] = [];
      /** One read gets what the server had when it was asked for; a held one waits. */
      const oneRead = <T,>(
        value: T,
        waits = held.card,
        waiting: Waiting[] = cardReads,
      ) =>
        waits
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
      const get = vi.fn<CustomerApi["get"]>((id) =>
        oneRead({
          customer_id: id,
          legal_name: "Sok Dara",
          phone_number: PHONE,
          active: true,
        } as CustomerDetail),
      );
      const read = vi.fn<CustomerLedgerApi["read"]>(() =>
        oneRead({
          section: "history",
          items: [],
          position: {
            credit_usd_cents: String(amounts.credit),
            total_owed_usd_cents: String(amounts.owed),
          },
        } as unknown as LedgerReply),
      );
      const customerPaidOnTime = vi.fn(() =>
        oneRead({ on_time: 9, invoice_count: amounts.due }),
      );
      const api = invoiceApi(list);
      api.get = vi.fn(() => oneRead(invoiceNow, held.invoice, invoiceReads));
      let refusal: InvoiceClientError | null = null;
      const send = vi.fn(() => {
        if (refusal !== null) return Promise.reject(refusal);
        invoiceNow = after.saved(old);
        amounts = after.amounts;
        return Promise.resolve(invoiceNow);
      });
      if (dialog.command === "deleteDraft") throw new Error("No save");
      api[dialog.command] = send;
      window.location.hash = `#/invoices/inv:${dialog.invoiceId}`;
      render(
        <InvoicesPage
          active
          actorId="actor-1"
          capabilities={null}
          customerApi={{ ...customerApi(), get }}
          invoiceApi={api}
          invoiceDocumentApi={documentApi()}
          language="en"
          leaseApi={leaseApi()}
          ledgerApi={{ read }}
          propertyId="property-1"
          reports={{ customerPaidOnTime }}
          today={TODAY}
        />,
      );
      await waitFor(() => {
        if (!buttons().includes(name)) throw new Error("No page");
      });
      await settled();
      return {
        /** The reads that wait now. */
        invoiceReads,
        cardReads,
        hold: () => {
          held.invoice = true;
          held.card = true;
        },
        reads: () => {
          const counts = [get, read, customerPaidOnTime].map(
            (one) => one.mock.calls.length,
          );
          return `${[...new Set(counts)].join(" or ")} read(s) of the card`;
        },
        sent: () => send.mock.calls.length,
        openWindow: async () => {
          await press(name);
          dialog.fill();
        },
        /** Presses the button in the window; without `refused` the press is saved. */
        press: async (refused: InvoiceClientError | null = null) => {
          refusal = refused;
          await press(dialog.send);
        },
      };
    };
    type Page = Awaited<ReturnType<typeof open>>;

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
    const cardWith = (shows: Amounts | string) => {
      if (typeof shows === "string")
        return `"Sok Dara", ${cardWords(shows, shows, shows, shows)}`;
      const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
      return `"Sok Dara", ${cardWords(
        PHONE,
        `9 of ${String(shows.due)} Invoices`,
        dollars(shows.credit),
        dollars(shows.owed),
      )}`;
    };
    const cardNow = () => {
      const card = document.getElementById("inv-cust")?.closest("section");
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
    /** What is wrong, one line for each fault; `report` makes one failure of them. */
    let faults: string[] = [];
    const sees = (
      where: string,
      page: Page,
      shows: Amounts | string,
      reads: number,
    ) => {
      const wanted = `${cardWith(shows)}, ${String(reads)} read(s) of the card`;
      const found = `${cardNow()}, ${page.reads()}`;
      if (found !== wanted)
        faults.push(`${where}: expected ${wanted}; found ${found}`);
    };
    const report = (part: string) => {
      expect
        .soft(faults.length, `${part}, the faults:\n${faults.join("\n")}\n`)
        .toBe(0);
      faults = [];
    };
    const NO_ANSWER = new InvoiceClientError(null, "NETWORK", true);
    const NO_RIGHT = new InvoiceClientError(403, "FORBIDDEN", false);

    for (const name of Object.keys(SAVED) as SaveName[]) {
      const { amounts } = SAVED[name];

      // 1. What stays as it is: nothing changed, so nothing is read again.
      let page = await open(name);
      sees(`${name}, the page opens`, page, BEFORE, 1);
      await page.openWindow();
      await page.press(NO_RIGHT);
      await press("Cancel");
      sees(`${name}, a 403, then Cancel`, page, BEFORE, 1);
      report(`${name}, the Customer card when nothing changed`);

      // 2. Saved, at the first press or after a press with no clear answer.
      for (const presses of [[null], [NO_ANSWER, null]]) {
        const where = `after ${name}${presses.length === 1 ? "" : ", no answer and then saved"}`;
        page = await open(name);
        await page.openWindow();
        page.hold();
        for (const one of presses) await page.press(one);
        expect(page.sent(), `${where}: the times it was sent`).toBe(
          presses.length,
        );
        // After no clear answer Issue and Adjust read the Invoice again, and its card with it.
        await finish(page.invoiceReads, "answer");
        sees(`${where}, the read of the card runs`, page, READING, 2);
        await finish(page.cardReads, "answer");
        sees(`${where}, the read of the card works`, page, amounts, 2);
        report(`The Customer card ${where}`);
      }

      page = await open(name);
      await page.openWindow();
      page.hold();
      await page.press();
      await finish(page.cardReads, "fail");
      sees(`after ${name}, the card's own read fails`, page, NOT_READ_NOW, 2);

      // 3. The first read of the card still runs when the change is saved.
      page = await open(name, true);
      const first = page.cardReads.splice(0);
      await page.openWindow();
      await page.press();
      await finish(first, "answer");
      const where = `after ${name}, the card's first read answers late`;
      sees(where, page, READING, 2);
      await finish(page.cardReads, "answer");
      sees(`${where}, then the new one answers`, page, amounts, 2);
      report(`The Customer card after ${name}, a read that fails or is late`);
    }
  });
});

describe("One page header (UI standard, DL-388)", () => {
  it("TEST-FE-2772 (UX-01, UX-03, UX-06) the Invoices list draws its head with PageHeader: no sub-line (it was hidden before, DL-389), New Quotation as the head's filled button, and the month switch under the header, not in it", async () => {
    show();
    await screen.findByRole("link", { name: "INV260001" });
    const head = box(document.querySelector("header.ui-pagehead"));
    expect(head.querySelector(".ui-pagehead-sub")).toBeNull();
    const actions = box(head.querySelector(".ui-pagehead-actions"));
    expect(actions.children).toHaveLength(1);
    expect(
      within(actions).getByRole("link", { name: "New Quotation" }),
    ).toHaveClass("ui-btn", "primary");
    expect(head).not.toContainElement(
      screen.getByRole("group", { name: "Month" }),
    );
    // No head of the old kind is left in the page.
    expect(document.querySelector(".ui-head, .shell-head")).toBeNull();
  });
});
