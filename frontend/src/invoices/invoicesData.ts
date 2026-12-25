// V1-058 R5: what the Invoices screens read and how they count an Invoice. Invoices name only
// the Customer id and the Lease id, so the Customer names and the Units come from the Customer
// and Lease lists; a person who may not read those still sees the Invoices, without names. There
// the names are a help. On Receive payment they are more: the Lease list decides who can be chosen,
// so the data says how each of the two lists was read.

import type { CustomerApi } from "../customerClient";
import type {
  InvoiceApi,
  InvoiceResource,
  InvoiceTypeCode,
  Money,
} from "../invoiceClient";
import type { LeaseApi, LeaseResource } from "../leaseClient";
import { typedCentsAboveZero } from "../shell/typedAmount";
import { invoiceTypeOf } from "./text";

/** "no_right": the person may not read the list, so it was not asked for. */
export type ListRead = "read" | "failed" | "no_right";

export interface InvoicesData {
  invoices: InvoiceResource[];
  /** Customer id → name. */
  names: ReadonlyMap<string, string>;
  /** Customer id → phone, for the printed Invoice. */
  phones: ReadonlyMap<string, string>;
  /** Lease id → Unit number. */
  leaseUnits: ReadonlyMap<string, string>;
  /** Lease id → Lease number (U101L0026), where the Lease has one. */
  leaseNumbers?: ReadonlyMap<string, string>;
  /** Customer id → the Unit of their newest signed Lease, for an Invoice with no Lease. */
  customerUnits: ReadonlyMap<string, string>;
  /** Customer id → their newest signed Lease, which a one-time charge is billed under. */
  customerLeases: ReadonlyMap<string, string>;
  /** The Leases that were read, for a page that shows a Lease's status beside a Customer. */
  leases?: readonly LeaseResource[];
  /** "no_right": `invoices` is empty because the person may not read them, not because none is. */
  invoiceList?: Exclude<ListRead, "failed">;
  /** How the Lease list was read; without it, or the Customer list, names and Units are missing. */
  leaseList?: ListRead;
  /** How the Customer list was read. */
  customerList?: ListRead;
  /** What the person may do with Invoices, from the server. */
  capabilities: readonly string[];
}

// More pages than this means something is wrong; V1 has one building of a few dozen Units.
const MAX_PAGES = 100;

async function allPages<T>(
  load: (cursor?: string) => Promise<{ items: T[]; next: string | null }>,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await load(cursor);
    items.push(...result.items);
    if (result.next === null) return items;
    cursor = result.next;
  }
  // Totals from a cut-off list would be wrong, so the page says it could not read them.
  throw new Error("Too many pages");
}

/** Every page of a list and how it was read; no items when it failed or was not asked for. */
async function listOrState<T>(
  may: boolean,
  load: (cursor?: string) => Promise<{ items: T[]; next: string | null }>,
): Promise<{ items: T[]; state: ListRead }> {
  if (!may) return { items: [], state: "no_right" };
  try {
    return { items: await allPages(load), state: "read" };
  } catch {
    return { items: [], state: "failed" };
  }
}

export async function loadInvoicesData(
  apis: {
    invoiceApi: Pick<InvoiceApi, "list">;
    leaseApi: Pick<LeaseApi, "list">;
    customerApi: Pick<CustomerApi, "list">;
  },
  propertyId: string,
  /** A list the person may not read is not asked for; that is not a failed read. */
  may: { invoices: boolean; leases: boolean; customers: boolean } = {
    invoices: true,
    leases: true,
    customers: true,
  },
): Promise<InvoicesData> {
  let capabilities: string[] = [];
  const [invoices, leaseRead, customerRead] = await Promise.all([
    // A failed Invoice list fails the whole read.
    may.invoices
      ? allPages(async (cursor) => {
          const page = await apis.invoiceApi.list(
            propertyId,
            cursor === undefined ? {} : { cursor },
          );
          capabilities = page.capabilities;
          return { items: page.items, next: page.next_cursor };
        })
      : [],
    // For the Invoices the names are a help, not the record: a failed list leaves them out, and
    // the data says that it failed.
    listOrState(may.leases, async (cursor) => {
      const page = await apis.leaseApi.list(
        propertyId,
        cursor === undefined ? {} : { cursor },
      );
      return { items: page.items, next: page.next_cursor };
    }),
    listOrState(may.customers, async (cursor) => {
      const page = await apis.customerApi.list(
        propertyId,
        cursor === undefined ? {} : { cursor },
      );
      return { items: page.items, next: page.next_cursor };
    }),
  ]);
  const leases = leaseRead.items;
  const customers = customerRead.items;
  const names = new Map<string, string>();
  const phones = new Map<string, string>();
  for (const customer of customers) {
    names.set(customer.customer_id, customer.legal_name);
    if (customer.phone_number)
      phones.set(customer.customer_id, customer.phone_number);
  }
  const leaseUnits = new Map<string, string>();
  const leaseNumbers = new Map<string, string>();
  const customerUnits = new Map<string, string>();
  const customerLeases = new Map<string, string>();
  // Oldest first, so the newest signed Lease of a Customer is the one kept.
  const byStart = [...leases].sort((left, right) =>
    (left.start_date ?? "").localeCompare(right.start_date ?? ""),
  );
  for (const lease of byStart) {
    leaseUnits.set(lease.lease_id, lease.unit_number);
    if (lease.lease_number)
      leaseNumbers.set(lease.lease_id, lease.lease_number);
    if (!names.has(lease.primary_tenant_id))
      names.set(lease.primary_tenant_id, lease.primary_tenant_name);
    if (lease.status !== "DRAFTED" && lease.status !== "CANCELLED") {
      customerUnits.set(lease.primary_tenant_id, lease.unit_number);
      customerLeases.set(lease.primary_tenant_id, lease.lease_id);
    }
  }
  return {
    invoices,
    names,
    phones,
    leaseUnits,
    leaseNumbers,
    customerUnits,
    customerLeases,
    leases,
    invoiceList: may.invoices ? "read" : "no_right",
    leaseList: leaseRead.state,
    customerList: customerRead.state,
    capabilities,
  };
}

/** The Lease or the Customer list failed, so Customers or names are missing in this data. */
export function listFailed(data: InvoicesData): boolean {
  return data.leaseList === "failed" || data.customerList === "failed";
}

/**
 * Who Receive payment lists: every Customer with a signed Lease, and every Customer who owes on an
 * issued Invoice without one (a daily or weekly guest pays the stay Invoice this way).
 */
export function payerIds(data: InvoicesData): string[] {
  const ids = new Set(data.customerLeases.keys());
  for (const invoice of data.invoices)
    if (
      (invoice.status === "UNPAID" || invoice.status === "PARTIALLY_PAID") &&
      cents(invoice.outstanding_balance) > 0
    )
      ids.add(invoice.customer_id);
  return [...ids];
}

/** Typed dollars as cents; null when not clear or not above zero (DL-407). */
export const centsOf = typedCentsAboveZero;

/** Whole cents of an amount; the server sends at most a few thousand dollars per Invoice. */
export function cents(money: Money): number {
  return Number(money.minor_units);
}

export type InvoiceState =
  | "draft"
  | "void"
  | "paid"
  | "overdue"
  | "part"
  | "unpaid";

/**
 * An Invoice is overdue on the day after its Due Date while anything is owed; there is no grace
 * period (BR-INV-051).
 */
export function stateOf(invoice: InvoiceResource, today: string): InvoiceState {
  if (invoice.status === "DRAFT") return "draft";
  if (invoice.status === "VOID") return "void";
  if (invoice.status === "PAID" || cents(invoice.outstanding_balance) <= 0)
    return "paid";
  if (invoice.due_date !== null && invoice.due_date < today) return "overdue";
  return cents(invoice.active_application_total) > 0 ? "part" : "unpaid";
}

/** The four summary cards: every issued Invoice, still owed, overdue, and any amount paid. */
export type InvoiceCard = "all" | "open" | "overdue" | "paid";

export function inCard(
  invoice: InvoiceResource,
  card: InvoiceCard,
  today: string,
): boolean {
  const state = stateOf(invoice, today);
  if (state === "draft" || state === "void") return false;
  if (card === "all") return true;
  if (card === "open") return cents(invoice.outstanding_balance) > 0;
  if (card === "overdue") return state === "overdue";
  return paidOf(invoice) > 0;
}

/** What was paid toward the Invoice, never more than it bills. */
export function paidOf(invoice: InvoiceResource): number {
  return Math.min(
    cents(invoice.adjusted_total),
    cents(invoice.active_application_total),
  );
}

/** The amount on each card for these Invoices. */
export function cardAmount(
  invoices: readonly InvoiceResource[],
  card: InvoiceCard,
  today: string,
): number {
  return invoices
    .filter((invoice) => inCard(invoice, card, today))
    .reduce(
      (sum, invoice) =>
        sum +
        (card === "all"
          ? cents(invoice.adjusted_total)
          : card === "paid"
            ? paidOf(invoice)
            : Math.max(0, cents(invoice.outstanding_balance))),
      0,
    );
}

export type InvoicePeriod = "all" | "month" | "last" | "pick";

/** "2026-10-25" → "2026-09". */
export function monthBefore(month: string): string {
  const year = Number(month.slice(0, 4));
  const number = Number(month.slice(5, 7));
  return number === 1
    ? `${String(year - 1)}-12`
    : `${String(year)}-${String(number - 1).padStart(2, "0")}`;
}

/** The month the period shows, or null for All. A month means the Due Date is in it. */
export function periodMonth(
  period: InvoicePeriod,
  today: string,
  picked: string,
): string | null {
  if (period === "all") return null;
  if (period === "month") return today.slice(0, 7);
  if (period === "last") return monthBefore(today.slice(0, 7));
  return picked;
}

/** The Invoices of the chosen month, type and Customer; Drafts have no Due Date yet. */
export function filtered(
  invoices: readonly InvoiceResource[],
  month: string | null,
  type: InvoiceTypeCode | "all",
  customerId: string | null,
): InvoiceResource[] {
  return invoices.filter(
    (invoice) =>
      (type === "all" || invoiceTypeOf(invoice) === type) &&
      (customerId === null || invoice.customer_id === customerId) &&
      (month === null || invoice.due_date?.startsWith(month) === true),
  );
}

/** The Unit of an Invoice: its Lease's Unit, else the Customer's Unit. */
export function unitOf(data: InvoicesData, invoice: InvoiceResource): string {
  return (
    (invoice.lease_id !== null
      ? data.leaseUnits.get(invoice.lease_id)
      : undefined) ??
    data.customerUnits.get(invoice.customer_id) ??
    ""
  );
}

/** Newest first by number; the numbers count up, so this is also the order they were made. */
export function sortInvoices(
  invoices: readonly InvoiceResource[],
): InvoiceResource[] {
  return [...invoices].sort(
    (left, right) =>
      right.invoice_date.localeCompare(left.invoice_date) ||
      right.invoice_number.localeCompare(left.invoice_number, undefined, {
        numeric: true,
      }),
  );
}

/** Days from one "yyyy-mm-dd" to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

/** The day after a "yyyy-mm-dd". */
export function dayAfter(day: string): string {
  return new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
}

/**
 * DL-250 step 3: the Invoices of the building chosen in the side menu. An Invoice follows the
 * Unit of its Lease, else the Unit of the Customer's newest signed Lease; one with neither (such as
 * a short-stay guest's) shows under every building.
 */
export function invoicesInBuilding(
  data: InvoicesData,
  showsUnit: (unitId: string | null | undefined) => boolean,
): InvoicesData {
  const unitOfLease = new Map(
    (data.leases ?? []).map((lease) => [lease.lease_id, lease.unit_id]),
  );
  return {
    ...data,
    invoices: data.invoices.filter((invoice) => {
      const leaseId =
        invoice.lease_id ?? data.customerLeases.get(invoice.customer_id);
      return showsUnit(
        leaseId === undefined ? undefined : unitOfLease.get(leaseId),
      );
    }),
  };
}
