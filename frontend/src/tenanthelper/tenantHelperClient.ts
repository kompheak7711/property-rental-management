// Tenant helper step 6 (DL-274, mock-up phase 4 "App pages"): the Owner's settings tab and the
// "Tenant helper history" page. The settings are for the Owner (tenant_helper.manage); the
// history is for the Owner and the Manager (tenant_helper.history). The server checks the rights.

export interface TenantHelperCard {
  enabled: boolean;
  monthly_limit_usd_cents: number;
  daily_answers_per_tenant: number;
  version: number;
  month_cost: string;
  month_used_percent: number;
}

export interface TenantHelperChange {
  enabled: boolean;
  monthly_limit_usd_cents: number;
  daily_answers_per_tenant: number;
  reason: string;
}

export type HelperMessageKind =
  | "QUESTION"
  | "ANSWER"
  | "HANDOFF"
  | "LIMIT"
  | "NOTICE";

export type HelperReason =
  | "NOT_KNOWN"
  | "COMPLAINT"
  | "MONEY_DISPUTE"
  | "LEGAL"
  | "MOVING_OUT"
  | "ANGRY"
  | "ASKED_FOR_PERSON"
  | "TOO_OLD"
  | "LEASE_ENDED";

/** The Problem report the AI filled for a question, and whether the tenant tapped Send. */
export interface HelperReport {
  type_name_en: string;
  type_name_kh: string;
  urgent: boolean;
  sent: boolean;
  report_number: string | null;
  /** Not sent within 30 minutes: it is not used. */
  expired: boolean;
}

export interface HelperMessage {
  id: string;
  occurred_at: string;
  kind: HelperMessageKind;
  reply_to: string | null;
  unit_id: string | null;
  unit_number: string;
  tenant_name: string;
  body: string;
  reason: HelperReason | null;
  summary: string | null;
  report: HelperReport | null;
  cost: string;
}

export interface HelperUnit {
  unit_id: string;
  unit_number: string;
}

export interface HelperHistoryPage {
  items: HelperMessage[];
  units: HelperUnit[];
  next_before: string | null;
}

export interface TenantHelperApi {
  read: (propertyId: string) => Promise<TenantHelperCard>;
  save: (
    propertyId: string,
    version: number,
    change: TenantHelperChange,
  ) => Promise<TenantHelperCard>;
  history: (
    propertyId: string,
    unitId: string | null,
    before?: string | null,
  ) => Promise<HelperHistoryPage>;
}

/** 401 or 403: not this person's page. */
export class TenantHelperForbiddenError extends Error {
  constructor() {
    super("This person may not use this Tenant helper page.");
    this.name = "TenantHelperForbiddenError";
  }
}

/** 412: someone saved the settings first. */
export class TenantHelperChangedError extends Error {
  constructor() {
    super("The Tenant helper settings changed.");
    this.name = "TenantHelperChangedError";
  }
}

/** 422: a value is outside its range. */
export class TenantHelperInvalidError extends Error {
  constructor() {
    super("Check the Tenant helper settings.");
    this.name = "TenantHelperInvalidError";
  }
}

export class TenantHelperRequestError extends Error {
  constructor() {
    super("The Tenant helper request was not completed.");
    this.name = "TenantHelperRequestError";
  }
}

const KINDS: readonly HelperMessageKind[] = [
  "QUESTION",
  "ANSWER",
  "HANDOFF",
  "LIMIT",
  "NOTICE",
];
export const REASONS: readonly HelperReason[] = [
  "NOT_KNOWN",
  "COMPLAINT",
  "MONEY_DISPUTE",
  "LEGAL",
  "MOVING_OUT",
  "ANGRY",
  "ASKED_FOR_PERSON",
  "TOO_OLD",
  "LEASE_ENDED",
];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** A reason the app knows, else null (an unknown one is not shown). */
export function helperReason(value: unknown): HelperReason | null {
  return typeof value === "string" && REASONS.includes(value as HelperReason)
    ? (value as HelperReason)
    : null;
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
    throw new TenantHelperRequestError();
  }
  if (response.status === 401 || response.status === 403) {
    throw new TenantHelperForbiddenError();
  }
  if (response.status === 412) throw new TenantHelperChangedError();
  if (response.status === 422) throw new TenantHelperInvalidError();
  if (!response.ok) throw new TenantHelperRequestError();
  try {
    const payload: unknown = await response.json();
    if (!isObject(payload) || !isObject(payload.data)) {
      throw new TenantHelperRequestError();
    }
    return payload.data;
  } catch {
    throw new TenantHelperRequestError();
  }
}

export function tenantHelperCard(value: unknown): TenantHelperCard {
  if (
    !isObject(value) ||
    typeof value.enabled !== "boolean" ||
    typeof value.monthly_limit_usd_cents !== "number" ||
    typeof value.daily_answers_per_tenant !== "number" ||
    typeof value.version !== "number" ||
    typeof value.month_cost !== "string" ||
    typeof value.month_used_percent !== "number"
  ) {
    throw new TenantHelperRequestError();
  }
  return {
    enabled: value.enabled,
    monthly_limit_usd_cents: value.monthly_limit_usd_cents,
    daily_answers_per_tenant: value.daily_answers_per_tenant,
    version: value.version,
    month_cost: value.month_cost,
    month_used_percent: value.month_used_percent,
  };
}

function helperReport(value: unknown): HelperReport | null {
  if (!isObject(value)) return null;
  return {
    type_name_en:
      typeof value.type_name_en === "string" ? value.type_name_en : "",
    type_name_kh:
      typeof value.type_name_kh === "string" ? value.type_name_kh : "",
    urgent: value.urgent === true,
    sent: value.sent === true,
    report_number:
      typeof value.report_number === "string" ? value.report_number : null,
    expired: value.expired === true,
  };
}

export function helperMessage(value: unknown): HelperMessage {
  if (
    !isObject(value) ||
    typeof value.id !== "string" ||
    typeof value.occurred_at !== "string" ||
    typeof value.kind !== "string" ||
    !KINDS.includes(value.kind as HelperMessageKind) ||
    typeof value.body !== "string" ||
    typeof value.cost !== "string"
  ) {
    throw new TenantHelperRequestError();
  }
  return {
    id: value.id,
    occurred_at: value.occurred_at,
    kind: value.kind as HelperMessageKind,
    reply_to: typeof value.reply_to === "string" ? value.reply_to : null,
    unit_id: typeof value.unit_id === "string" ? value.unit_id : null,
    unit_number: typeof value.unit_number === "string" ? value.unit_number : "",
    tenant_name: typeof value.tenant_name === "string" ? value.tenant_name : "",
    body: value.body,
    reason: helperReason(value.reason),
    summary: typeof value.summary === "string" ? value.summary : null,
    report: helperReport(value.report),
    cost: value.cost,
  };
}

function helperUnit(value: unknown): HelperUnit {
  if (
    !isObject(value) ||
    typeof value.unit_id !== "string" ||
    typeof value.unit_number !== "string"
  ) {
    throw new TenantHelperRequestError();
  }
  return { unit_id: value.unit_id, unit_number: value.unit_number };
}

function base(propertyId: string): string {
  return `/properties/${encodeURIComponent(propertyId)}/tenant-helper`;
}

export const tenantHelperApi: TenantHelperApi = {
  async read(propertyId) {
    return tenantHelperCard(await request(base(propertyId), { method: "GET" }));
  },
  async save(propertyId, version, change) {
    const token = csrfToken();
    if (token === null || token.length === 0) {
      throw new TenantHelperRequestError();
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
    return tenantHelperCard(data);
  },
  async history(propertyId, unitId, before) {
    const query = new URLSearchParams({ limit: "50" });
    if (unitId) query.set("unit_id", unitId);
    if (before) query.set("before", before);
    const data = await request(
      `${base(propertyId)}/history?${query.toString()}`,
      { method: "GET" },
    );
    if (!Array.isArray(data.items) || !Array.isArray(data.units)) {
      throw new TenantHelperRequestError();
    }
    return {
      items: data.items.map(helperMessage),
      units: data.units.map(helperUnit),
      next_before:
        typeof data.next_before === "string" ? data.next_before : null,
    };
  },
};
