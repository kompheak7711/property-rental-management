// Accountant AI step 5 (DL-283): the Month note on the Financial statements. After a month is
// closed, the AI writes a short note; the server works out every number and checks every number
// in the note, and sends the words only when they all match. This client only reads and sends.

import {
  csrfToken,
  isObject,
  LedgerError,
  maybeText,
  record,
  request,
  text,
  whole,
} from "./ledgerClient";

export type MonthNoteStatus =
  | "WAITING"
  | "ASKING"
  | "SHOWN"
  | "STOPPED"
  | "NO_AI"
  | "FAILED";

export interface MonthNoteTry {
  id: string;
  try_no: number;
  status: MonthNoteStatus;
  why: string | null;
  /** Only when every number matched (status SHOWN). */
  words: string | null;
  numbers_checked: number | null;
  wrong_number: string | null;
  asked_at: string;
  finished_at: string | null;
  asked_by_name: string | null;
  cost_micro_usd: number;
}

export interface MonthNote {
  month: string;
  closed: boolean;
  closed_at: string | null;
  enabled: boolean;
  limit_used: boolean;
  note: MonthNoteTry | null;
}

export interface MonthNoteApi {
  read: (propertyId: string, month: string) => Promise<MonthNote>;
  /** "Write again" (the Owner); the same request id gives the same answer. */
  again: (
    propertyId: string,
    month: string,
    requestId: string,
  ) => Promise<void>;
}

const STATUSES: readonly MonthNoteStatus[] = [
  "WAITING",
  "ASKING",
  "SHOWN",
  "STOPPED",
  "NO_AI",
  "FAILED",
];

function root(propertyId: string): string {
  return `/api/v1/properties/${encodeURIComponent(propertyId)}/ledger/month-note`;
}

function flag(value: unknown): boolean {
  if (typeof value !== "boolean") throw new LedgerError();
  return value;
}

function count(value: unknown): number | null {
  return value === null || value === undefined ? null : whole(value);
}

function tryOf(value: unknown): MonthNoteTry {
  const row = record(value);
  const status = text(row.status);
  if (!(STATUSES as readonly string[]).includes(status))
    throw new LedgerError();
  return {
    id: text(row.id),
    try_no: whole(row.try_no),
    status: status as MonthNoteStatus,
    why: maybeText(row.why),
    words: maybeText(row.words),
    numbers_checked: count(row.numbers_checked),
    wrong_number: maybeText(row.wrong_number),
    asked_at: text(row.asked_at),
    finished_at: maybeText(row.finished_at),
    asked_by_name: maybeText(row.asked_by_name),
    cost_micro_usd: count(row.cost_micro_usd) ?? 0,
  };
}

export const monthNoteApi: MonthNoteApi = {
  async read(propertyId, month) {
    const data = record(
      await request(`${root(propertyId)}?month=${encodeURIComponent(month)}`),
    );
    return {
      month: text(data.month),
      closed: flag(data.closed),
      closed_at: maybeText(data.closed_at),
      enabled: flag(data.enabled),
      limit_used: flag(data.limit_used),
      note: isObject(data.note) ? tryOf(data.note) : null,
    };
  },
  async again(propertyId, month, requestId) {
    await request(`${root(propertyId)}/again`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken(),
      },
      body: JSON.stringify({ month, request_id: requestId }),
    });
  },
};
