// AI Manager step 3 (DL-263, mock-up phase 4 "App pages"): the Owner's settings card and the
// "AI Manager history" page. Owner only (ai_manager.manage); the server checks the right.

/** DL-288: an app user who may be the Manager in the AI Manager bot. */
export interface AiManagerChoice {
  actor_id: string;
  name: string;
}

export interface AiManagerCard {
  enabled: boolean;
  owner_telegram_user_id: number | null;
  report_time: string;
  big_payment_usd_cents: number;
  quiet_from: string;
  quiet_until: string;
  monthly_limit_usd_cents: number;
  version: number;
  month_cost: string;
  month_used_percent: number;
  // DL-288: the Manager in the AI Manager bot ("Manager's Telegram").
  manager_actor_id: string | null;
  manager_name: string | null;
  manager_telegram_user_id: number | null;
  manager_language: "km" | "en" | null;
  manager_choices: AiManagerChoice[];
  // DL-291: the "Day review and needs attention" lines.
  review: AiManagerReview;
}

/** DL-291: the day review time and the "needs attention" numbers (ranges of migration 473). */
export interface AiManagerReview {
  day_review_time: string;
  urgent_repair_minutes: number;
  repair_urgent_days: number;
  repair_normal_days: number;
  repeat_problem_count: number;
  repeat_problem_days: number;
  meter_late_days: number;
  late_count_per_week: number;
  expense_wait_days: number;
}

export type AiManagerReviewChange = AiManagerReview & { reason: string };

/** The 473 defaults, for an answer without the review lines. */
export const REVIEW_DEFAULTS: AiManagerReview = {
  day_review_time: "18:00",
  urgent_repair_minutes: 60,
  repair_urgent_days: 1,
  repair_normal_days: 3,
  repeat_problem_count: 3,
  repeat_problem_days: 30,
  meter_late_days: 1,
  late_count_per_week: 2,
  expense_wait_days: 2,
};

/** The allowed range of each number (migration 473, the server checks them again). */
export const REVIEW_RANGES: Record<
  Exclude<keyof AiManagerReview, "day_review_time">,
  readonly [number, number]
> = {
  urgent_repair_minutes: [15, 1440],
  repair_urgent_days: [1, 30],
  repair_normal_days: [1, 60],
  repeat_problem_count: [2, 20],
  repeat_problem_days: [7, 365],
  meter_late_days: [1, 15],
  late_count_per_week: [1, 7],
  expense_wait_days: [1, 30],
};

/** DL-288: set the Manager (both values) or clear it (both null). */
export interface AiManagerManagerChange {
  manager_actor_id: string | null;
  manager_telegram_user_id: number | null;
  reason: string;
}

export interface AiManagerChange {
  enabled: boolean;
  owner_telegram_user_id: number | null;
  report_time: string;
  big_payment_usd_cents: number;
  quiet_from: string;
  quiet_until: string;
  monthly_limit_usd_cents: number;
  reason: string;
}

export type AiMessageKind =
  | "QUESTION"
  | "ANSWER"
  | "MORNING_REPORT"
  | "WARNING"
  | "BLOCKED"
  | "LIMIT"
  | "NOTICE"
  | "HELLO"
  | "DAY_REVIEW"
  | "SUGGESTION"
  | "TASK_NOTE"
  | "HANDOVER"
  | "FAQ_SUGGESTION";

export interface AiMessage {
  id: string;
  occurred_at: string;
  kind: AiMessageKind;
  reply_to: string | null;
  body: string;
  cost: string;
  /** DL-288: the Owner's chat or the Manager's. */
  chat_role: "OWNER" | "MANAGER";
}

export interface AiHistoryPage {
  items: AiMessage[];
  next_before: string | null;
}

export interface AiManagerApi {
  read: (propertyId: string) => Promise<AiManagerCard>;
  save: (
    propertyId: string,
    version: number,
    change: AiManagerChange,
  ) => Promise<AiManagerCard>;
  saveManager: (
    propertyId: string,
    version: number,
    change: AiManagerManagerChange,
  ) => Promise<AiManagerCard>;
  saveReview: (
    propertyId: string,
    version: number,
    change: AiManagerReviewChange,
  ) => Promise<AiManagerCard>;
  history: (
    propertyId: string,
    before?: string | null,
  ) => Promise<AiHistoryPage>;
}

/** 401 or 403: only the Owner may use these. */
export class AiManagerForbiddenError extends Error {
  constructor() {
    super("Only the Owner may use the AI Manager.");
    this.name = "AiManagerForbiddenError";
  }
}

/** 412: someone saved the settings first. */
export class AiManagerChangedError extends Error {
  constructor() {
    super("The AI Manager settings changed.");
    this.name = "AiManagerChangedError";
  }
}

/** 422: a value is outside its range. */
export class AiManagerInvalidError extends Error {
  constructor() {
    super("Check the AI Manager settings.");
    this.name = "AiManagerInvalidError";
  }
}

export class AiManagerRequestError extends Error {
  constructor() {
    super("The AI Manager request was not completed.");
    this.name = "AiManagerRequestError";
  }
}

const KINDS: readonly AiMessageKind[] = [
  "QUESTION",
  "ANSWER",
  "MORNING_REPORT",
  "WARNING",
  "BLOCKED",
  "LIMIT",
  "NOTICE",
  "HELLO",
  // DL-289: the 18:00 day review, the suggestion cards and the Cannot do notes of staff tasks.
  "DAY_REVIEW",
  "SUGGESTION",
  "TASK_NOTE",
  // DL-290: a customer's message nobody at the Front desk answered in 2 office hours.
  "HANDOVER",
  // DL-290: an FAQ suggestion card (Add to FAQ, No) from an office reply.
  "FAQ_SUGGESTION",
];
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function reviewOf(value: Record<string, unknown>): AiManagerReview {
  const number = (key: keyof typeof REVIEW_RANGES): number => {
    const found = value[key];
    return typeof found === "number" && Number.isInteger(found)
      ? found
      : REVIEW_DEFAULTS[key];
  };
  return {
    day_review_time:
      typeof value.day_review_time === "string" &&
      CLOCK.test(value.day_review_time)
        ? value.day_review_time
        : REVIEW_DEFAULTS.day_review_time,
    urgent_repair_minutes: number("urgent_repair_minutes"),
    repair_urgent_days: number("repair_urgent_days"),
    repair_normal_days: number("repair_normal_days"),
    repeat_problem_count: number("repeat_problem_count"),
    repeat_problem_days: number("repeat_problem_days"),
    meter_late_days: number("meter_late_days"),
    late_count_per_week: number("late_count_per_week"),
    expense_wait_days: number("expense_wait_days"),
  };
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
    throw new AiManagerRequestError();
  }
  if (response.status === 401 || response.status === 403) {
    throw new AiManagerForbiddenError();
  }
  if (response.status === 412) throw new AiManagerChangedError();
  if (response.status === 422) throw new AiManagerInvalidError();
  if (!response.ok) throw new AiManagerRequestError();
  try {
    const payload: unknown = await response.json();
    if (!isObject(payload) || !isObject(payload.data)) {
      throw new AiManagerRequestError();
    }
    return payload.data;
  } catch {
    throw new AiManagerRequestError();
  }
}

export function aiManagerCard(value: unknown): AiManagerCard {
  if (
    !isObject(value) ||
    typeof value.enabled !== "boolean" ||
    !(
      value.owner_telegram_user_id === null ||
      typeof value.owner_telegram_user_id === "number"
    ) ||
    typeof value.report_time !== "string" ||
    !CLOCK.test(value.report_time) ||
    typeof value.big_payment_usd_cents !== "number" ||
    typeof value.quiet_from !== "string" ||
    typeof value.quiet_until !== "string" ||
    typeof value.monthly_limit_usd_cents !== "number" ||
    typeof value.version !== "number" ||
    typeof value.month_cost !== "string" ||
    typeof value.month_used_percent !== "number"
  ) {
    throw new AiManagerRequestError();
  }
  return {
    enabled: value.enabled,
    owner_telegram_user_id: value.owner_telegram_user_id,
    report_time: value.report_time,
    big_payment_usd_cents: value.big_payment_usd_cents,
    quiet_from: value.quiet_from,
    quiet_until: value.quiet_until,
    monthly_limit_usd_cents: value.monthly_limit_usd_cents,
    version: value.version,
    month_cost: value.month_cost,
    month_used_percent: value.month_used_percent,
    manager_actor_id:
      typeof value.manager_actor_id === "string"
        ? value.manager_actor_id
        : null,
    manager_name:
      typeof value.manager_name === "string" ? value.manager_name : null,
    manager_telegram_user_id:
      typeof value.manager_telegram_user_id === "number"
        ? value.manager_telegram_user_id
        : null,
    manager_language:
      value.manager_language === "km" || value.manager_language === "en"
        ? value.manager_language
        : null,
    manager_choices: Array.isArray(value.manager_choices)
      ? value.manager_choices.filter(
          (choice): choice is AiManagerChoice =>
            isObject(choice) &&
            typeof choice.actor_id === "string" &&
            typeof choice.name === "string",
        )
      : [],
    review: reviewOf(value),
  };
}

function aiMessage(value: unknown): AiMessage {
  if (
    !isObject(value) ||
    typeof value.id !== "string" ||
    typeof value.occurred_at !== "string" ||
    typeof value.kind !== "string" ||
    !KINDS.includes(value.kind as AiMessageKind) ||
    typeof value.body !== "string" ||
    typeof value.cost !== "string"
  ) {
    throw new AiManagerRequestError();
  }
  return {
    id: value.id,
    occurred_at: value.occurred_at,
    kind: value.kind as AiMessageKind,
    reply_to: typeof value.reply_to === "string" ? value.reply_to : null,
    body: value.body,
    cost: value.cost,
    chat_role: value.chat_role === "MANAGER" ? "MANAGER" : "OWNER",
  };
}

function base(propertyId: string): string {
  return `/properties/${encodeURIComponent(propertyId)}/ai-manager`;
}

export const aiManagerApi: AiManagerApi = {
  async read(propertyId) {
    return aiManagerCard(await request(base(propertyId), { method: "GET" }));
  },
  async save(propertyId, version, change) {
    const token = csrfToken();
    if (token === null || token.length === 0) throw new AiManagerRequestError();
    const data = await request(base(propertyId), {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": token,
        "If-Match": `"${String(version)}"`,
      },
      body: JSON.stringify(change),
    });
    return aiManagerCard(data);
  },
  async saveManager(propertyId, version, change) {
    const token = csrfToken();
    if (token === null || token.length === 0) throw new AiManagerRequestError();
    const data = await request(`${base(propertyId)}/manager`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": token,
        "If-Match": `"${String(version)}"`,
      },
      body: JSON.stringify(change),
    });
    return aiManagerCard(data);
  },
  async saveReview(propertyId, version, change) {
    const token = csrfToken();
    if (token === null || token.length === 0) throw new AiManagerRequestError();
    const data = await request(`${base(propertyId)}/review`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": token,
        "If-Match": `"${String(version)}"`,
      },
      body: JSON.stringify(change),
    });
    return aiManagerCard(data);
  },
  async history(propertyId, before) {
    const query = new URLSearchParams({ limit: "50" });
    if (before) query.set("before", before);
    const data = await request(
      `${base(propertyId)}/history?${query.toString()}`,
      {
        method: "GET",
      },
    );
    if (!Array.isArray(data.items)) throw new AiManagerRequestError();
    return {
      items: data.items.map(aiMessage),
      next_before:
        typeof data.next_before === "string" ? data.next_before : null,
    };
  },
};

/** Whole dollars and cents typed by a person ("500" or "500.00") to integer cents. */
export function centsFromText(text: string): number | null {
  const match = /^\s*\$?\s*(\d{1,7})(?:\.(\d{1,2}))?\s*$/.exec(text);
  if (match === null) return null;
  const whole = Number(match[1]);
  const part = Number((match[2] ?? "").padEnd(2, "0"));
  return whole * 100 + part;
}

/** Integer cents to "$1,234.50". */
export function usdText(cents: number): string {
  const whole = Math.floor(cents / 100);
  const part = String(cents % 100).padStart(2, "0");
  return `$${whole.toLocaleString("en-US")}.${part}`;
}
