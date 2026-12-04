// All reports in one place, step 2 (DL-293, mock-up phase 4 "Settings: Reports group"): the
// Owner's Reports group card. Owner only (ai_manager.manage); the server checks the right.

export type ReportsGroupTopic =
  | "DAILY"
  | "URGENT"
  | "MONEY"
  | "TASKS"
  | "AI_STAFF";

export type BrokenReason =
  | "bot_removed"
  | "group_deleted"
  | "no_rights"
  | "topics_off";

export interface ReportsGroupCheck {
  checked_at: string;
  owner_in: boolean | null;
  manager_in: boolean | null;
  others: number | null;
}

export interface ReportsGroupCard {
  state: "NOT_LINKED" | "LINKED" | "BROKEN";
  enabled: boolean;
  title: string | null;
  language: "en" | "km";
  linked_at: string | null;
  linked_by_owner: boolean;
  broken_reason: BrokenReason | null;
  broken_at: string | null;
  ai_manager_on: boolean;
  manager_set: boolean;
  manager_name: string | null;
  check: ReportsGroupCheck | null;
  /** People other than the Owner and the Manager who joined and have not left (newest 5). */
  joined: { name: string; at: string }[];
  last_post: { at: string; topic: ReportsGroupTopic } | null;
  topics: ReportsGroupTopic[];
  version: number;
}

export interface ReportsGroupApi {
  read: (propertyId: string) => Promise<ReportsGroupCard>;
  save: (
    propertyId: string,
    version: number,
    change: { enabled: boolean; language: "en" | "km" },
  ) => Promise<ReportsGroupCard>;
  forget: (propertyId: string, version: number) => Promise<ReportsGroupCard>;
}

/** 401 or 403: only the Owner may use the card. */
export class ReportsGroupForbiddenError extends Error {
  constructor() {
    super("Only the Owner may change the Reports group.");
    this.name = "ReportsGroupForbiddenError";
  }
}

/** 412: someone changed the group first. */
export class ReportsGroupChangedError extends Error {
  constructor() {
    super("The Reports group changed.");
    this.name = "ReportsGroupChangedError";
  }
}

/** 409: no group is linked any more. */
export class ReportsGroupNotLinkedError extends Error {
  constructor() {
    super("No Reports group is linked.");
    this.name = "ReportsGroupNotLinkedError";
  }
}

export class ReportsGroupRequestError extends Error {
  constructor() {
    super("The Reports group request was not completed.");
    this.name = "ReportsGroupRequestError";
  }
}

const TOPICS: readonly ReportsGroupTopic[] = [
  "DAILY",
  "URGENT",
  "MONEY",
  "TASKS",
  "AI_STAFF",
];
const REASONS: readonly BrokenReason[] = [
  "bot_removed",
  "group_deleted",
  "no_rights",
  "topics_off",
];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function flag(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function isTopic(value: unknown): value is ReportsGroupTopic {
  return TOPICS.includes(value as ReportsGroupTopic);
}

function checkOf(value: unknown): ReportsGroupCheck | null {
  if (!isObject(value) || typeof value.checked_at !== "string") return null;
  return {
    checked_at: value.checked_at,
    owner_in: flag(value.owner_in),
    manager_in: flag(value.manager_in),
    others:
      typeof value.others === "number" && Number.isInteger(value.others)
        ? value.others
        : null,
  };
}

/** The card from the server; anything it does not know is left out, a wrong shape throws. */
export function reportsGroupCard(value: unknown): ReportsGroupCard {
  if (
    !isObject(value) ||
    (value.state !== "NOT_LINKED" &&
      value.state !== "LINKED" &&
      value.state !== "BROKEN") ||
    typeof value.version !== "number" ||
    !Number.isInteger(value.version)
  ) {
    throw new ReportsGroupRequestError();
  }
  const last = value.last_post;
  return {
    state: value.state,
    enabled: value.enabled === true,
    title: text(value.title),
    language: value.language === "km" ? "km" : "en",
    linked_at: text(value.linked_at),
    linked_by_owner: value.linked_by_owner === true,
    broken_reason: REASONS.includes(value.broken_reason as BrokenReason)
      ? (value.broken_reason as BrokenReason)
      : null,
    broken_at: text(value.broken_at),
    ai_manager_on: value.ai_manager_on === true,
    manager_set: value.manager_set === true,
    manager_name: text(value.manager_name),
    check: checkOf(value.check),
    joined: Array.isArray(value.joined)
      ? value.joined.flatMap((person) =>
          isObject(person) &&
          typeof person.name === "string" &&
          typeof person.at === "string"
            ? [{ name: person.name, at: person.at }]
            : [],
        )
      : [],
    last_post:
      isObject(last) && typeof last.at === "string" && isTopic(last.topic)
        ? { at: last.at, topic: last.topic }
        : null,
    topics: Array.isArray(value.topics)
      ? TOPICS.filter((topic) => (value.topics as unknown[]).includes(topic))
      : [],
    version: value.version,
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

async function request(path: string, init: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(path, { credentials: "include", ...init });
  } catch {
    throw new ReportsGroupRequestError();
  }
  if (response.status === 401 || response.status === 403) {
    throw new ReportsGroupForbiddenError();
  }
  if (response.status === 412) throw new ReportsGroupChangedError();
  if (response.status === 409) throw new ReportsGroupNotLinkedError();
  if (!response.ok) throw new ReportsGroupRequestError();
  try {
    const payload: unknown = await response.json();
    if (!isObject(payload) || !isObject(payload.data)) {
      throw new ReportsGroupRequestError();
    }
    return payload.data;
  } catch {
    throw new ReportsGroupRequestError();
  }
}

function base(propertyId: string): string {
  return `/properties/${encodeURIComponent(propertyId)}/reports-group`;
}

function changeHeaders(version: number): Record<string, string> {
  const token = csrfToken();
  if (token === null || token.length === 0)
    throw new ReportsGroupRequestError();
  return {
    "Content-Type": "application/json",
    "X-CSRF-Token": token,
    "If-Match": `"${String(version)}"`,
  };
}

export const reportsGroupApi: ReportsGroupApi = {
  async read(propertyId) {
    return reportsGroupCard(await request(base(propertyId), { method: "GET" }));
  },
  async save(propertyId, version, change) {
    const data = await request(base(propertyId), {
      method: "PUT",
      headers: changeHeaders(version),
      body: JSON.stringify(change),
    });
    return reportsGroupCard(data);
  },
  async forget(propertyId, version) {
    const data = await request(`${base(propertyId)}/forget`, {
      method: "POST",
      headers: changeHeaders(version),
    });
    return reportsGroupCard(data);
  },
};
