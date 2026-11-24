// Front desk AI step 6 (DL-280): the Owner's settings tab (settings, office days, photos of each
// Unit type), the "Front desk AI history" page and the Contact office draft discard. The tab is for
// the Owner (front_desk_ai.manage); the history for the Owner and the Manager
// (front_desk_ai.history); the discard for the front desk (telegram.contact). The server checks
// the rights again.

export interface FrontDeskAiCard {
  enabled: boolean;
  monthly_limit_usd_cents: number;
  daily_answers_per_person: number;
  memory_days: number;
  keep_months: number;
  version: number;
  month_cost: string;
  month_used_percent: number;
}

export interface FrontDeskAiChange {
  enabled: boolean;
  monthly_limit_usd_cents: number;
  daily_answers_per_person: number;
  memory_days: number;
  keep_months: number;
  reason: string;
}

/** The office days shared by the Front desk AI and the Tenant helper. 1 is Monday, 7 Sunday. */
export interface OfficeDays {
  open_weekdays: number[];
  /** "HH:MM". */
  morning_opens: string;
  morning_closes: string;
  afternoon_opens: string;
  afternoon_closes: string;
  version: number;
}

export type OfficeDaysChange = Omit<OfficeDays, "version"> & {
  reason: string;
};

export interface UnitPhoto {
  id: string;
  width: number;
  height: number;
  size_bytes: number;
  added_at: string;
}

export interface UnitTypePhotos {
  code: string;
  name_en: string;
  name_km: string;
  photos: UnitPhoto[];
}

export type DeskMessageKind =
  | "QUESTION"
  | "ANSWER"
  | "HANDOFF"
  | "LIMIT"
  | "NOTICE";

export type DeskReason =
  | "NOT_KNOWN"
  | "DISCOUNT"
  | "COMPLAINT"
  | "LEGAL"
  | "GROUP_DEAL"
  | "ANGRY"
  | "ASKED_FOR_PERSON"
  | "TOO_OLD"
  | "TENANT";

export type DeskLanguage = "km" | "en" | "zh" | "ko";

export interface DeskMessage {
  id: string;
  occurred_at: string;
  kind: DeskMessageKind;
  reply_to: string | null;
  sender_name: string;
  language: DeskLanguage | null;
  body: string;
  reason: DeskReason | null;
  tools_used: string[];
  cost: string;
}

export interface DeskHistoryPage {
  items: DeskMessage[];
  next_before: string | null;
}

export const PHOTO_MAX_BYTES = 15 * 1024 * 1024;
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type PhotoType = (typeof PHOTO_TYPES)[number];

export interface FrontDeskAiApi {
  read: (propertyId: string) => Promise<FrontDeskAiCard>;
  save: (
    propertyId: string,
    version: number,
    change: FrontDeskAiChange,
  ) => Promise<FrontDeskAiCard>;
  officeDays: (propertyId: string) => Promise<OfficeDays>;
  saveOfficeDays: (
    propertyId: string,
    version: number,
    change: OfficeDaysChange,
  ) => Promise<OfficeDays>;
  photos: (propertyId: string) => Promise<UnitTypePhotos[]>;
  addPhoto: (
    propertyId: string,
    unitType: string,
    file: File,
    reason: string,
  ) => Promise<void>;
  removePhoto: (
    propertyId: string,
    photoId: string,
    reason: string,
  ) => Promise<void>;
  history: (
    propertyId: string,
    language: DeskLanguage | null,
    before?: string | null,
  ) => Promise<DeskHistoryPage>;
  discardDraft: (
    propertyId: string,
    messageId: string,
    reason: string,
  ) => Promise<void>;
}

/** 401 or 403: not this person's page. */
export class FrontDeskForbiddenError extends Error {
  constructor() {
    super("This person may not use this Front desk AI page.");
    this.name = "FrontDeskForbiddenError";
  }
}

/** 412: someone saved first. */
export class FrontDeskChangedError extends Error {
  constructor() {
    super("The Front desk AI settings changed.");
    this.name = "FrontDeskChangedError";
  }
}

/** 422: a value is outside its range; `code` is the server's code (FRONT_DESK_PHOTO_…) or null. */
export class FrontDeskInvalidError extends Error {
  readonly code: string | null;

  constructor(code: string | null = null) {
    super("Check the Front desk AI values.");
    this.name = "FrontDeskInvalidError";
    this.code = code;
  }
}

/** 404: the photo or the draft is not there any more. */
export class FrontDeskGoneError extends Error {
  constructor() {
    super("The Front desk AI item is not there.");
    this.name = "FrontDeskGoneError";
  }
}

export class FrontDeskRequestError extends Error {
  constructor() {
    super("The Front desk AI request was not completed.");
    this.name = "FrontDeskRequestError";
  }
}

const KINDS: readonly DeskMessageKind[] = [
  "QUESTION",
  "ANSWER",
  "HANDOFF",
  "LIMIT",
  "NOTICE",
];
export const DESK_REASONS: readonly DeskReason[] = [
  "NOT_KNOWN",
  "DISCOUNT",
  "COMPLAINT",
  "LEGAL",
  "GROUP_DEAL",
  "ANGRY",
  "ASKED_FOR_PERSON",
  "TOO_OLD",
  "TENANT",
];
export const DESK_LANGUAGES: readonly DeskLanguage[] = ["km", "en", "zh", "ko"];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** A reason the app knows, else null (an unknown one is not shown). */
export function deskReason(value: unknown): DeskReason | null {
  return typeof value === "string" && DESK_REASONS.includes(value as DeskReason)
    ? (value as DeskReason)
    : null;
}

function deskLanguage(value: unknown): DeskLanguage | null {
  return typeof value === "string" &&
    DESK_LANGUAGES.includes(value as DeskLanguage)
    ? (value as DeskLanguage)
    : null;
}

function csrfToken(): string {
  const prefix = "__Host-prm_csrf=";
  const entry = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  const token =
    entry === undefined ? "" : decodeURIComponent(entry.slice(prefix.length));
  if (token.length === 0) throw new FrontDeskRequestError();
  return token;
}

async function errorCode(response: Response): Promise<string | null> {
  try {
    const payload: unknown = await response.json();
    if (isObject(payload) && isObject(payload.error)) {
      const code = payload.error.code;
      return typeof code === "string" ? code : null;
    }
  } catch {
    // No readable body: no code.
  }
  return null;
}

async function request(
  path: string,
  init: RequestInit,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(path, { credentials: "include", ...init });
  } catch {
    throw new FrontDeskRequestError();
  }
  if (response.status === 401 || response.status === 403) {
    throw new FrontDeskForbiddenError();
  }
  if (response.status === 404) throw new FrontDeskGoneError();
  if (response.status === 412) throw new FrontDeskChangedError();
  if (response.status === 422) {
    throw new FrontDeskInvalidError(await errorCode(response));
  }
  if (!response.ok) throw new FrontDeskRequestError();
  try {
    const payload: unknown = await response.json();
    if (!isObject(payload) || !isObject(payload.data)) {
      throw new FrontDeskRequestError();
    }
    return payload.data;
  } catch {
    throw new FrontDeskRequestError();
  }
}

function send(
  method: "PUT" | "POST",
  body: unknown,
  version?: number,
): RequestInit {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-CSRF-Token": csrfToken(),
  };
  if (version !== undefined) headers["If-Match"] = `"${String(version)}"`;
  return { method, headers, body: JSON.stringify(body) };
}

export function frontDeskAiCard(value: unknown): FrontDeskAiCard {
  if (
    !isObject(value) ||
    typeof value.enabled !== "boolean" ||
    typeof value.monthly_limit_usd_cents !== "number" ||
    typeof value.daily_answers_per_person !== "number" ||
    typeof value.memory_days !== "number" ||
    typeof value.keep_months !== "number" ||
    typeof value.version !== "number" ||
    typeof value.month_cost !== "string" ||
    typeof value.month_used_percent !== "number"
  ) {
    throw new FrontDeskRequestError();
  }
  return {
    enabled: value.enabled,
    monthly_limit_usd_cents: value.monthly_limit_usd_cents,
    daily_answers_per_person: value.daily_answers_per_person,
    memory_days: value.memory_days,
    keep_months: value.keep_months,
    version: value.version,
    month_cost: value.month_cost,
    month_used_percent: value.month_used_percent,
  };
}

/** "07:00:00" or "07:00" as "07:00". */
function hhmm(value: unknown): string {
  if (typeof value !== "string" || !/^\d{2}:\d{2}/.test(value)) {
    throw new FrontDeskRequestError();
  }
  return value.slice(0, 5);
}

export function officeDaysOf(value: unknown): OfficeDays {
  if (
    !isObject(value) ||
    !Array.isArray(value.open_weekdays) ||
    typeof value.version !== "number"
  ) {
    throw new FrontDeskRequestError();
  }
  return {
    open_weekdays: value.open_weekdays
      .filter(
        (day): day is number => typeof day === "number" && day >= 1 && day <= 7,
      )
      .sort((a, b) => a - b),
    morning_opens: hhmm(value.morning_opens),
    morning_closes: hhmm(value.morning_closes),
    afternoon_opens: hhmm(value.afternoon_opens),
    afternoon_closes: hhmm(value.afternoon_closes),
    version: value.version,
  };
}

function unitPhoto(value: unknown): UnitPhoto {
  if (!isObject(value) || typeof value.id !== "string") {
    throw new FrontDeskRequestError();
  }
  const whole = (item: unknown) => (typeof item === "number" ? item : 0);
  return {
    id: value.id,
    width: whole(value.width),
    height: whole(value.height),
    size_bytes: whole(value.size_bytes),
    added_at: typeof value.added_at === "string" ? value.added_at : "",
  };
}

function unitTypePhotos(value: unknown): UnitTypePhotos {
  if (
    !isObject(value) ||
    typeof value.code !== "string" ||
    !Array.isArray(value.photos)
  ) {
    throw new FrontDeskRequestError();
  }
  return {
    code: value.code,
    name_en: typeof value.name_en === "string" ? value.name_en : value.code,
    name_km: typeof value.name_km === "string" ? value.name_km : "",
    photos: value.photos.map(unitPhoto),
  };
}

export function deskMessage(value: unknown): DeskMessage {
  if (
    !isObject(value) ||
    typeof value.id !== "string" ||
    typeof value.occurred_at !== "string" ||
    typeof value.kind !== "string" ||
    !KINDS.includes(value.kind as DeskMessageKind) ||
    typeof value.body !== "string" ||
    typeof value.cost !== "string"
  ) {
    throw new FrontDeskRequestError();
  }
  return {
    id: value.id,
    occurred_at: value.occurred_at,
    kind: value.kind as DeskMessageKind,
    reply_to: typeof value.reply_to === "string" ? value.reply_to : null,
    sender_name: typeof value.sender_name === "string" ? value.sender_name : "",
    language: deskLanguage(value.language),
    body: value.body,
    reason: deskReason(value.reason),
    tools_used: Array.isArray(value.tools_used)
      ? value.tools_used.filter(
          (tool): tool is string => typeof tool === "string",
        )
      : [],
    cost: value.cost,
  };
}

function base(propertyId: string): string {
  return `/properties/${encodeURIComponent(propertyId)}/front-desk-ai`;
}

/** The address of one saved photo (a JPEG), for an <img>. */
export function unitPhotoUrl(propertyId: string, photoId: string): string {
  return `${base(propertyId)}/photos/${encodeURIComponent(photoId)}`;
}

/** The file's type: the browser's, else from the name; "" when it is not a photo type. */
export function photoType(file: File): PhotoType | "" {
  if ((PHOTO_TYPES as readonly string[]).includes(file.type)) {
    return file.type as PhotoType;
  }
  const name = file.name.toLowerCase();
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  return "";
}

/** The file as base64, without the "data:…;base64," part. */
function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === "string" ? reader.result : "";
      const comma = url.indexOf(",");
      if (comma < 0) reject(new FrontDeskRequestError());
      else resolve(url.slice(comma + 1));
    };
    reader.onerror = () => {
      reject(new FrontDeskRequestError());
    };
    reader.readAsDataURL(file);
  });
}

export const frontDeskAiApi: FrontDeskAiApi = {
  async read(propertyId) {
    return frontDeskAiCard(await request(base(propertyId), { method: "GET" }));
  },
  async save(propertyId, version, change) {
    return frontDeskAiCard(
      await request(base(propertyId), send("PUT", change, version)),
    );
  },
  async officeDays(propertyId) {
    return officeDaysOf(
      await request(`${base(propertyId)}/office-days`, { method: "GET" }),
    );
  },
  async saveOfficeDays(propertyId, version, change) {
    return officeDaysOf(
      await request(
        `${base(propertyId)}/office-days`,
        send("PUT", change, version),
      ),
    );
  },
  async photos(propertyId) {
    const data = await request(`${base(propertyId)}/photos`, {
      method: "GET",
    });
    if (!Array.isArray(data.types)) throw new FrontDeskRequestError();
    return data.types.map(unitTypePhotos);
  },
  async addPhoto(propertyId, unitType, file, reason) {
    const type = photoType(file);
    if (type === "") {
      throw new FrontDeskInvalidError("FRONT_DESK_PHOTO_FILE_TYPE_NOT_ALLOWED");
    }
    if (file.size > PHOTO_MAX_BYTES) {
      throw new FrontDeskInvalidError("FRONT_DESK_PHOTO_FILE_TOO_LARGE");
    }
    await request(
      `${base(propertyId)}/photos`,
      send("POST", {
        unit_type: unitType,
        media_type: type,
        content_base64: await base64Of(file),
        reason,
      }),
    );
  },
  async removePhoto(propertyId, photoId, reason) {
    await request(
      `${base(propertyId)}/photos/${encodeURIComponent(photoId)}/remove`,
      send("POST", { reason }),
    );
  },
  async history(propertyId, language, before) {
    const query = new URLSearchParams({ limit: "50" });
    if (language) query.set("language", language);
    if (before) query.set("before", before);
    const data = await request(
      `${base(propertyId)}/history?${query.toString()}`,
      { method: "GET" },
    );
    if (!Array.isArray(data.items)) throw new FrontDeskRequestError();
    return {
      items: data.items.map(deskMessage),
      next_before:
        typeof data.next_before === "string" ? data.next_before : null,
    };
  },
  async discardDraft(propertyId, messageId, reason) {
    await request(
      `${base(propertyId)}/drafts/${encodeURIComponent(messageId)}/discard`,
      send("POST", { reason }),
    );
  },
};
