// Accountant AI step 6 (DL-281, mock-up phase 4 "Settings and history"): the Owner's settings tab
// and the "Accountant AI history" page. Both are for the Owner (accountant_ai.manage); the server
// checks the right again.

export interface AccountantAiCard {
  enabled: boolean;
  monthly_limit_usd_cents: number;
  version: number;
  month_cost: string;
  month_used_percent: number;
}

export interface AccountantAiChange {
  enabled: boolean;
  monthly_limit_usd_cents: number;
  reason: string;
}

export type AccountantAiJob = "READ_BILL" | "BOOKS_CHECK" | "MONTH_NOTE";

export const JOBS: readonly AccountantAiJob[] = [
  "READ_BILL",
  "BOOKS_CHECK",
  "MONTH_NOTE",
];

/** One reading, night check or month note. `details` holds the job's own numbers. */
export interface AccountantAiHistoryItem {
  id: string;
  job: AccountantAiJob;
  occurred_at: string;
  /** Empty when the app started it (the night check, the first month note try). */
  who_name: string | null;
  status: string;
  why: string | null;
  cost: string;
  details: Record<string, unknown>;
}

export interface AccountantAiHistoryPage {
  items: AccountantAiHistoryItem[];
  next_before: string | null;
}

export interface AccountantAiApi {
  read: (propertyId: string) => Promise<AccountantAiCard>;
  save: (
    propertyId: string,
    version: number,
    change: AccountantAiChange,
  ) => Promise<AccountantAiCard>;
  history: (
    propertyId: string,
    job: AccountantAiJob | null,
    before?: string | null,
  ) => Promise<AccountantAiHistoryPage>;
}

/** 401 or 403: not this person's page. */
export class AccountantAiForbiddenError extends Error {
  constructor() {
    super("This person may not use this Accountant AI page.");
    this.name = "AccountantAiForbiddenError";
  }
}

/** 412: someone saved the settings first. */
export class AccountantAiChangedError extends Error {
  constructor() {
    super("The Accountant AI settings changed.");
    this.name = "AccountantAiChangedError";
  }
}

/** 422: a value is outside its range. */
export class AccountantAiInvalidError extends Error {
  constructor() {
    super("Check the Accountant AI settings.");
    this.name = "AccountantAiInvalidError";
  }
}

export class AccountantAiRequestError extends Error {
  constructor() {
    super("The Accountant AI request was not completed.");
    this.name = "AccountantAiRequestError";
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function csrfToken(): string | null {
  const prefix = "__Host-prm_csrf=";
  const entry = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return entry === undefined
    ? null
    : decodeURIComponent(entry.slice(prefix.length));
}

async function request(
  path: string,
  init: RequestInit,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(path, { credentials: "include", ...init });
  } catch {
    throw new AccountantAiRequestError();
  }
  if (response.status === 401 || response.status === 403) {
    throw new AccountantAiForbiddenError();
  }
  if (response.status === 412) throw new AccountantAiChangedError();
  if (response.status === 422) throw new AccountantAiInvalidError();
  if (!response.ok) throw new AccountantAiRequestError();
  try {
    const payload: unknown = await response.json();
    if (!isObject(payload) || !isObject(payload.data)) {
      throw new AccountantAiRequestError();
    }
    return payload.data;
  } catch {
    throw new AccountantAiRequestError();
  }
}

export function accountantAiCard(value: unknown): AccountantAiCard {
  if (
    !isObject(value) ||
    typeof value.enabled !== "boolean" ||
    typeof value.monthly_limit_usd_cents !== "number" ||
    typeof value.version !== "number" ||
    typeof value.month_cost !== "string" ||
    typeof value.month_used_percent !== "number"
  ) {
    throw new AccountantAiRequestError();
  }
  return {
    enabled: value.enabled,
    monthly_limit_usd_cents: value.monthly_limit_usd_cents,
    version: value.version,
    month_cost: value.month_cost,
    month_used_percent: value.month_used_percent,
  };
}

export function historyItem(value: unknown): AccountantAiHistoryItem {
  if (
    !isObject(value) ||
    typeof value.id !== "string" ||
    typeof value.occurred_at !== "string" ||
    typeof value.job !== "string" ||
    !JOBS.includes(value.job as AccountantAiJob) ||
    typeof value.status !== "string" ||
    typeof value.cost !== "string"
  ) {
    throw new AccountantAiRequestError();
  }
  return {
    id: value.id,
    job: value.job as AccountantAiJob,
    occurred_at: value.occurred_at,
    who_name: typeof value.who_name === "string" ? value.who_name : null,
    status: value.status,
    why: typeof value.why === "string" ? value.why : null,
    cost: value.cost,
    details: isObject(value.details) ? value.details : {},
  };
}

function base(propertyId: string): string {
  return `/properties/${encodeURIComponent(propertyId)}/accountant-ai`;
}

export const accountantAiApi: AccountantAiApi = {
  async read(propertyId) {
    return accountantAiCard(await request(base(propertyId), { method: "GET" }));
  },
  async save(propertyId, version, change) {
    const token = csrfToken();
    if (token === null || token.length === 0) {
      throw new AccountantAiRequestError();
    }
    const data = await request(base(propertyId), {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": token,
        "If-Match": `"${String(version)}"`,
      },
      body: JSON.stringify(change),
    });
    return accountantAiCard(data);
  },
  async history(propertyId, job, before) {
    const query = new URLSearchParams({ limit: "50" });
    if (job) query.set("job", job);
    if (before) query.set("before", before);
    const data = await request(
      `${base(propertyId)}/history?${query.toString()}`,
      { method: "GET" },
    );
    if (!Array.isArray(data.items)) throw new AccountantAiRequestError();
    return {
      items: data.items.map(historyItem),
      next_before:
        typeof data.next_before === "string" ? data.next_before : null,
    };
  },
};
