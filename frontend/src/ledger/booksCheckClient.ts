// Accountant AI step 4 (DL-282): the Books check page. The server finds every line itself (app
// rules, no AI) and checks the right again; the AI only wrote the reason of an unusual amount at
// night. This client only reads and sends.

import {
  csrfToken,
  isObject,
  LedgerError,
  list,
  maybeText,
  record,
  request,
  text,
  whole,
} from "./ledgerClient";

export type BooksGroup = "FIX" | "CHECK" | "INFO";

export interface BooksLine {
  key: string;
  group: BooksGroup;
  kind: string;
  ref: string | null;
  amount_cents: number | null;
  since: string | null;
  details: Record<string, unknown>;
  ai_reason: string | null;
}

export interface BooksChecked {
  key: string;
  kind: string;
  ref: string | null;
  amount_cents: number | null;
  note: string;
  by_name: string | null;
  at: string;
}

export interface BooksRun {
  run_on: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  why: string | null;
}

export interface BooksCheck {
  today: string;
  last_run: BooksRun | null;
  lines: BooksLine[];
  checked: BooksChecked[];
}

export interface BooksCheckApi {
  read: (propertyId: string) => Promise<BooksCheck>;
  /** "Checked, it is fine" with a note; the same request id gives the same answer. */
  mark: (
    propertyId: string,
    lineKey: string,
    note: string,
    requestId: string,
  ) => Promise<void>;
}

const GROUPS: readonly BooksGroup[] = ["FIX", "CHECK", "INFO"];

function root(propertyId: string): string {
  return `/api/v1/properties/${encodeURIComponent(propertyId)}/ledger/books-check/lines`;
}

function cents(value: unknown): number | null {
  return value === null || value === undefined ? null : whole(value);
}

function lineOf(value: unknown): BooksLine {
  const row = record(value);
  const group = text(row.group);
  if (!(GROUPS as readonly string[]).includes(group)) throw new LedgerError();
  return {
    key: text(row.key),
    group: group as BooksGroup,
    kind: text(row.kind),
    ref: maybeText(row.ref),
    amount_cents: cents(row.amount_cents),
    since: maybeText(row.since),
    details: isObject(row.details) ? row.details : {},
    ai_reason: maybeText(row.ai_reason),
  };
}

export const booksCheckApi: BooksCheckApi = {
  async read(propertyId) {
    const data = record(await request(root(propertyId)));
    const run =
      data.last_run === null || data.last_run === undefined
        ? null
        : record(data.last_run);
    return {
      today: text(data.today),
      last_run:
        run === null
          ? null
          : {
              run_on: text(run.run_on),
              started_at: text(run.started_at),
              finished_at: maybeText(run.finished_at),
              status: text(run.status),
              why: maybeText(run.why),
            },
      lines: list(data.lines).map(lineOf),
      checked: list(data.checked).map((item) => {
        const row = record(item);
        return {
          key: text(row.key),
          kind: text(row.kind),
          ref: maybeText(row.ref),
          amount_cents: cents(row.amount_cents),
          note: text(row.note),
          by_name: maybeText(row.by_name),
          at: text(row.at),
        };
      }),
    };
  },
  async mark(propertyId, lineKey, note, requestId) {
    await request(`${root(propertyId)}/checked`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken(),
      },
      body: JSON.stringify({
        line_key: lineKey,
        note,
        request_id: requestId,
      }),
    });
  },
};
