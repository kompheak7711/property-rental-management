// Accountant AI step 3 (DL-281): the bill of an Expense form. The person adds a photo of the bill
// (or "No bill" with a reason) and may tap Read the bill: the office job reads the photo and the
// form fills, each field marked "AI read" until the person changes it. Before sending, the form
// asks the server for bills already recorded that look the same; to send anyway needs a reason.
// The server checks every right, photo and field again.

import {
  LedgerError,
  csrfToken,
  list,
  maybeText,
  record,
  request,
  text,
} from "./ledgerClient";

export type ReadingForm =
  | "URGENT_REPORT"
  | "BRING_BILL"
  | "RECORD_EXPENSE"
  | "SUPPLIER_BILL";

export type ReadingStatus =
  | "WAITING"
  | "READING"
  | "DONE"
  | "UNREADABLE"
  | "LIMIT"
  | "OFF"
  | "FAILED";

export interface BillPhoto {
  id: string;
  width: number;
  height: number;
}

/** What the AI read, after the server's checks; a field that failed is null. */
export interface BillRead {
  supplier_id: string | null;
  supplier_name: string | null;
  supplier_read: string | null;
  bill_date: string | null;
  bill_number: string | null;
  currency: "USD" | "KHR" | null;
  total_minor: number | null;
  items: string[];
  account_code: string | null;
  account_name: string | null;
  account_name_km: string | null;
  account_reason: string | null;
  unit_id: string | null;
  unit_number: string | null;
}

export interface BillReading {
  id: string;
  status: ReadingStatus;
  why: string | null;
  result: BillRead | null;
}

export interface RepeatedBill {
  kind: "REQUEST" | "EXPENSE";
  id: string;
  number: string | null;
  spent_on: string | null;
  amount_cents: number | null;
  currency: string | null;
  original_amount_minor: number | null;
  supplier_name: string | null;
  why: string;
}

/** A record's bill, for the approver. */
export interface RecordBill {
  photos: BillPhoto[];
  no_bill_reason: string | null;
  bill_number: string | null;
  repeat_of: RepeatedBill[];
  repeat_reason: string | null;
  ai_read: { form: string; result: BillRead } | null;
}

export interface BillSearch {
  currency: "USD" | "KHR";
  spent_on: string;
  supplier_id: string | null;
  amount_cents: number | null;
  riel_amount: number | null;
  bill_number: string | null;
  skip_request: string | null;
  skip_expense: string | null;
}

/** The bill sent with the form. */
export interface BillSent {
  photo_ids: string[];
  no_bill_reason: string | null;
  repeat_reason: string | null;
  bill_number?: string | null;
}

export interface BillApi {
  state: (
    propertyId: string,
  ) => Promise<{ enabled: boolean; limit_used: boolean }>;
  addPhoto: (propertyId: string, file: File) => Promise<BillPhoto>;
  photoUrl: (propertyId: string, photoId: string) => string;
  askReading: (
    propertyId: string,
    photoId: string,
    form: ReadingForm,
  ) => Promise<BillReading>;
  reading: (propertyId: string, readingId: string) => Promise<BillReading>;
  repeated: (propertyId: string, search: BillSearch) => Promise<RepeatedBill[]>;
  billOf: (
    propertyId: string,
    record: { request_id?: string; expense_id?: string },
  ) => Promise<RecordBill>;
}

export const BILL_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;

const STATUSES: readonly ReadingStatus[] = [
  "WAITING",
  "READING",
  "DONE",
  "UNREADABLE",
  "LIMIT",
  "OFF",
  "FAILED",
];

function base(propertyId: string): string {
  return `/api/v1/properties/${encodeURIComponent(propertyId)}/ledger`;
}

function maybeWhole(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new LedgerError();
  }
  return value;
}

function photoOf(value: unknown): BillPhoto {
  const row = record(value);
  return {
    id: text(row.id),
    width: maybeWhole(row.width) ?? 0,
    height: maybeWhole(row.height) ?? 0,
  };
}

export function readOf(value: unknown): BillRead {
  const row = record(value);
  const currency = maybeText(row.currency);
  return {
    supplier_id: maybeText(row.supplier_id),
    supplier_name: maybeText(row.supplier_name),
    supplier_read: maybeText(row.supplier_read),
    bill_date: maybeText(row.bill_date),
    bill_number: maybeText(row.bill_number),
    currency: currency === "USD" || currency === "KHR" ? currency : null,
    total_minor: maybeWhole(row.total_minor),
    items: Array.isArray(row.items)
      ? row.items.filter((item): item is string => typeof item === "string")
      : [],
    account_code: maybeText(row.account_code),
    account_name: maybeText(row.account_name),
    account_name_km: maybeText(row.account_name_km),
    account_reason: maybeText(row.account_reason),
    unit_id: maybeText(row.unit_id),
    unit_number: maybeText(row.unit_number),
  };
}

function readingOf(value: unknown): BillReading {
  const row = record(value);
  const status = text(row.status);
  if (!(STATUSES as readonly string[]).includes(status)) {
    throw new LedgerError();
  }
  return {
    id: text(row.id),
    status: status as ReadingStatus,
    why: maybeText(row.why),
    result:
      row.result === null || row.result === undefined
        ? null
        : readOf(row.result),
  };
}

function repeatOf(value: unknown): RepeatedBill {
  const row = record(value);
  return {
    kind: text(row.kind) === "REQUEST" ? "REQUEST" : "EXPENSE",
    id: text(row.id),
    number: maybeText(row.number),
    spent_on: maybeText(row.spent_on),
    amount_cents: maybeWhole(row.amount_cents),
    currency: maybeText(row.currency),
    original_amount_minor: maybeWhole(row.original_amount_minor),
    supplier_name: maybeText(row.supplier_name),
    why: text(row.why),
  };
}

/** The file as base64, without the "data:…;base64," part. */
function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === "string" ? reader.result : "";
      const comma = url.indexOf(",");
      if (comma < 0) reject(new LedgerError());
      else resolve(url.slice(comma + 1));
    };
    reader.onerror = () => {
      reject(new LedgerError());
    };
    reader.readAsDataURL(file);
  });
}

async function post(path: string, body: object): Promise<unknown> {
  return request(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken(),
    },
    body: JSON.stringify(body),
  });
}

export const billApi: BillApi = {
  async state(propertyId) {
    const row = record(await request(`${base(propertyId)}/bill-reading-state`));
    return {
      enabled: row.enabled === true,
      limit_used: row.limit_used === true,
    };
  },
  async addPhoto(propertyId, file) {
    return photoOf(
      await post(`${base(propertyId)}/bill-photos`, {
        media_type: file.type,
        content_base64: await base64Of(file),
      }),
    );
  },
  photoUrl(propertyId, photoId) {
    return `${base(propertyId)}/bill-photos/${encodeURIComponent(photoId)}`;
  },
  async askReading(propertyId, photoId, form) {
    return readingOf(
      await post(`${base(propertyId)}/bill-readings`, {
        photo_id: photoId,
        form,
      }),
    );
  },
  async reading(propertyId, readingId) {
    return readingOf(
      await request(
        `${base(propertyId)}/bill-readings/${encodeURIComponent(readingId)}`,
      ),
    );
  },
  async repeated(propertyId, search) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(search)) {
      if (value !== null && value !== "") query.set(key, String(value));
    }
    return list(
      await request(`${base(propertyId)}/repeated-bills?${query.toString()}`),
    ).map(repeatOf);
  },
  async billOf(propertyId, which) {
    const query = new URLSearchParams();
    if (which.request_id !== undefined)
      query.set("request_id", which.request_id);
    if (which.expense_id !== undefined)
      query.set("expense_id", which.expense_id);
    const row = record(
      await request(`${base(propertyId)}/bills?${query.toString()}`),
    );
    const read =
      row.ai_read === null || row.ai_read === undefined
        ? null
        : record(row.ai_read);
    return {
      photos: list(row.photos).map(photoOf),
      no_bill_reason: maybeText(row.no_bill_reason),
      bill_number: maybeText(row.bill_number),
      repeat_of: Array.isArray(row.repeat_of)
        ? row.repeat_of.map(repeatOf)
        : [],
      repeat_reason: maybeText(row.repeat_reason),
      ai_read:
        read?.result === null || read?.result === undefined
          ? null
          : { form: text(read.form), result: readOf(read.result) },
    };
  },
};
