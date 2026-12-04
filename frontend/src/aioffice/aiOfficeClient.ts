// AI Manager upgrade step 6 (DL-291, mock-up phase 4 "AI staff · AI office"): the AI office
// page for the Owner and the Manager (right "AI office"), one day at a time, and New task (right
// "Give tasks"). The server checks every right again and shows only what the reader's rights
// open; this file only reads and checks the answers.
// All reports in one place, step 1 (DL-292): the Reports list, one day's reports or a search of
// all days; the server leaves out the topics the reader's rights do not open.

export type AiStaffId =
  | "AI_MANAGER"
  | "TENANT_HELPER"
  | "FRONT_DESK_AI"
  | "ACCOUNTANT_AI";

export interface BooksCheck {
  status: string;
  fix: number;
  check: number;
}

export interface AiStaffCard {
  staff: AiStaffId;
  enabled: boolean;
  /** The day's work: reviews, answers, hand-overs, bills read and so on. */
  counts: Record<string, number>;
  /** The Accountant AI's Books check of that day, for a reader with the Books right. */
  books: BooksCheck | null;
  /** May the reader open this AI staff's history (and see its cost)? */
  history: boolean;
  month_cost: string | null;
  monthly_limit: string | null;
  month_used_percent: number | null;
}

export interface OfficeTaskRef {
  number: string;
  employee: string | null;
  employee_km: string | null;
  due_on: string | null;
}

export interface OfficeSuggestion {
  number: number;
  made_on: string;
  time: string;
  area: string;
  text_en: string;
  text_km: string;
  unit: string | null;
  unit_id: string | null;
  problem_report: string | null;
  problem_report_id: string | null;
  employee_id: string | null;
  employee: string | null;
  employee_km: string | null;
  due_on: string | null;
  decision: "GIVEN" | "NOT_NOW" | "NOT_DECIDED" | null;
  chat_role: "OWNER" | "MANAGER" | "OFFICE" | null;
  decided_by: string | null;
  decided_time: string | null;
  decided_on: string | null;
  task: OfficeTaskRef | null;
  /** Still waiting for Give task or Not now. */
  open: boolean;
}

export type OfficeTaskStatus = "OPEN" | "LATE" | "DONE" | "CANNOT_DO";

export interface OfficeTask {
  number: string;
  title_en: string;
  title_km: string;
  details: string | null;
  unit: string | null;
  unit_id: string | null;
  problem_report: string | null;
  problem_report_id: string | null;
  employee: string;
  employee_km: string;
  due_on: string;
  status: OfficeTaskStatus;
  note: string | null;
  ended_on: string | null;
  ended_time: string | null;
  given_by: string | null;
  given_role: string;
  given_on: string;
  given_time: string;
  ai_suggested: boolean;
}

export interface OfficeQuestion {
  time: string;
  area: string;
  employee: string;
  employee_km: string;
  question_en: string;
  question_km: string;
  status: "ANSWERED" | "NO_ANSWER" | "WAITING";
  answer: "YES" | "NO" | "TEXT" | null;
  note: string | null;
  answered_time: string | null;
  unit: string | null;
  unit_id: string | null;
  problem_report: string | null;
  problem_report_id: string | null;
}

export interface OfficeHandover {
  time: string;
  source: string;
  who_en: string;
  who_km: string;
  summary: string;
  sent_to: string[];
  to_manager: boolean;
  answered_by: string | null;
  answered_by_km: string | null;
  answered_time: string | null;
  status: "ANSWERED" | "WAITING";
}

export interface OfficeFaq {
  number: number;
  time: string;
  for_bots: "BOTH" | "TENANT" | "CUSTOMER";
  question_en: string;
  question_km: string;
  answer_en: string;
  answer_km: string;
  decision: "ADDED" | "NO" | "NOT_DECIDED" | null;
  chat_role: "OWNER" | "MANAGER" | "OFFICE" | null;
  decided_by: string | null;
  decided_time: string | null;
  faq_number: number | null;
  open: boolean;
}

export interface AiOfficeDay {
  day: string;
  today: string;
  can_give: boolean;
  can_faq: boolean;
  staff: AiStaffCard[];
  suggestions: OfficeSuggestion[];
  tasks: OfficeTask[];
  questions: OfficeQuestion[];
  handovers: OfficeHandover[];
  /** Null without the FAQ right. */
  faq: OfficeFaq[] | null;
}

export interface TaskPerson {
  employee_id: string;
  name: string;
  job: string | null;
  job_km: string | null;
}

export interface TaskUnit {
  unit_id: string;
  number: string;
}

export interface TaskReport {
  problem_report_id: string;
  number: string;
  unit: string | null;
  type_en: string | null;
  type_km: string | null;
  urgent: boolean;
}

export interface TaskChoices {
  day: string;
  today: string;
  people: TaskPerson[];
  units: TaskUnit[];
  problem_reports: TaskReport[];
}

export interface NewTaskInput {
  request_id: string;
  employee_id: string;
  due_on: string;
  unit_id: string | null;
  problem_report_id: string | null;
  title: string;
  details: string | null;
}

export interface SuggestionChoice {
  decision: "GIVE" | "NOT_NOW";
  /** Give task with another employee or due day (both together), like Change in the bot. */
  employee_id?: string;
  due_on?: string;
}

export interface GivenTask {
  result: "GIVEN" | "ALREADY";
  number: string;
}

export type ReportTopic = "DAILY" | "URGENT" | "MONEY" | "TASKS" | "AI_STAFF";

export const REPORT_TOPICS: readonly ReportTopic[] = [
  "DAILY",
  "URGENT",
  "MONEY",
  "TASKS",
  "AI_STAFF",
];

export interface ReportItem {
  id: string;
  topic: ReportTopic;
  kind: string;
  day: string;
  time: string;
  /** One of the two may be empty (the staff summary is Khmer only). */
  body_en: string | null;
  body_km: string | null;
}

export interface ReportsPage {
  /** The day shown; null for a search of all days. */
  day: string | null;
  today: string;
  search: string | null;
  /** The number of reports of each topic on that day (empty for a search). */
  counts: Partial<Record<ReportTopic, number>>;
  items: ReportItem[];
}

export interface ReportsQuery {
  day: string | null;
  topic: ReportTopic | null;
  /** At least 2 letters: all days, newest 50. */
  search: string | null;
}

export interface AiOfficeApi {
  day: (propertyId: string, day: string | null) => Promise<AiOfficeDay>;
  reports: (propertyId: string, query: ReportsQuery) => Promise<ReportsPage>;
  choices: (propertyId: string, day: string) => Promise<TaskChoices>;
  give: (propertyId: string, task: NewTaskInput) => Promise<GivenTask>;
  decide: (
    propertyId: string,
    number: number,
    choice: SuggestionChoice,
  ) => Promise<string>;
  faqDecide: (
    propertyId: string,
    number: number,
    decision: "ADD" | "NO",
  ) => Promise<string>;
}

/** 401 or 403: the person may not open the page or use the button. */
export class AiOfficeForbiddenError extends Error {
  constructor() {
    super("The AI office is for the Owner and the Manager.");
    this.name = "AiOfficeForbiddenError";
  }
}

/** 422: the app refused the values; `code` says why (AI_OFFICE_NOT_FREE and the like). */
export class AiOfficeInvalidError extends Error {
  readonly code: string;

  constructor(code: string) {
    super("The AI office refused these values.");
    this.name = "AiOfficeInvalidError";
    this.code = code;
  }
}

export class AiOfficeRequestError extends Error {
  constructor() {
    super("The AI office request was not completed.");
    this.name = "AiOfficeRequestError";
  }
}

const STAFF: readonly AiStaffId[] = [
  "AI_MANAGER",
  "TENANT_HELPER",
  "FRONT_DESK_AI",
  "ACCOUNTANT_AI",
];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function need(value: unknown): string {
  if (typeof value !== "string") throw new AiOfficeRequestError();
  return value;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T | null {
  return typeof value === "string" &&
    (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

function list<T>(value: unknown, read: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new AiOfficeRequestError();
  return value.map(read);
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
    throw new AiOfficeRequestError();
  }
  if (response.status === 401 || response.status === 403) {
    throw new AiOfficeForbiddenError();
  }
  if (response.status === 422) {
    let code = "AI_OFFICE_NOT_VALID";
    try {
      const payload: unknown = await response.json();
      if (
        isObject(payload) &&
        isObject(payload.error) &&
        typeof payload.error.code === "string"
      ) {
        code = payload.error.code;
      }
    } catch {
      // A 422 without a coded answer (a form check) keeps the general code.
    }
    throw new AiOfficeInvalidError(code);
  }
  if (!response.ok) throw new AiOfficeRequestError();
  try {
    const payload: unknown = await response.json();
    if (!isObject(payload) || !isObject(payload.data)) {
      throw new AiOfficeRequestError();
    }
    return payload.data;
  } catch {
    throw new AiOfficeRequestError();
  }
}

async function post(
  path: string,
  body: unknown,
): Promise<Record<string, unknown>> {
  const token = csrfToken();
  if (token === null || token.length === 0) throw new AiOfficeRequestError();
  return request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
    body: JSON.stringify(body),
  });
}

function staffCard(value: unknown): AiStaffCard {
  if (!isObject(value)) throw new AiOfficeRequestError();
  const staff = oneOf(value.staff, STAFF);
  if (staff === null || typeof value.enabled !== "boolean") {
    throw new AiOfficeRequestError();
  }
  const counts: Record<string, number> = {};
  let books: BooksCheck | null = null;
  if (isObject(value.counts)) {
    for (const [key, found] of Object.entries(value.counts)) {
      if (key === "books") {
        if (isObject(found) && typeof found.status === "string") {
          books = {
            status: found.status,
            fix: count(found.fix),
            check: count(found.check),
          };
        }
      } else if (typeof found === "number") {
        counts[key] = found;
      }
    }
  }
  return {
    staff,
    enabled: value.enabled,
    counts,
    books,
    history: value.history === true,
    month_cost: text(value.month_cost),
    monthly_limit: text(value.monthly_limit),
    month_used_percent:
      typeof value.month_used_percent === "number"
        ? value.month_used_percent
        : null,
  };
}

function taskRef(value: unknown): OfficeTaskRef | null {
  if (!isObject(value)) return null;
  return {
    number: need(value.number),
    employee: text(value.employee),
    employee_km: text(value.employee_km),
    due_on: text(value.due_on),
  };
}

function suggestion(value: unknown): OfficeSuggestion {
  if (!isObject(value) || typeof value.number !== "number") {
    throw new AiOfficeRequestError();
  }
  return {
    number: value.number,
    made_on: need(value.made_on),
    time: need(value.time),
    area: need(value.area),
    text_en: need(value.text_en),
    text_km: text(value.text_km) ?? need(value.text_en),
    unit: text(value.unit),
    unit_id: text(value.unit_id),
    problem_report: text(value.problem_report),
    problem_report_id: text(value.problem_report_id),
    employee_id: text(value.employee_id),
    employee: text(value.employee),
    employee_km: text(value.employee_km),
    due_on: text(value.due_on),
    decision: oneOf(value.decision, ["GIVEN", "NOT_NOW", "NOT_DECIDED"]),
    chat_role: oneOf(value.chat_role, ["OWNER", "MANAGER", "OFFICE"]),
    decided_by: text(value.decided_by),
    decided_time: text(value.decided_time),
    decided_on: text(value.decided_on),
    task: taskRef(value.task),
    open: value.open === true,
  };
}

function task(value: unknown): OfficeTask {
  if (!isObject(value)) throw new AiOfficeRequestError();
  const status = oneOf(value.status, ["OPEN", "LATE", "DONE", "CANNOT_DO"]);
  if (status === null) throw new AiOfficeRequestError();
  return {
    number: need(value.number),
    title_en: need(value.title_en),
    title_km: text(value.title_km) ?? need(value.title_en),
    details: text(value.details),
    unit: text(value.unit),
    unit_id: text(value.unit_id),
    problem_report: text(value.problem_report),
    problem_report_id: text(value.problem_report_id),
    employee: need(value.employee),
    employee_km: text(value.employee_km) ?? need(value.employee),
    due_on: need(value.due_on),
    status,
    note: text(value.note),
    ended_on: text(value.ended_on),
    ended_time: text(value.ended_time),
    given_by: text(value.given_by),
    given_role: need(value.given_role),
    given_on: need(value.given_on),
    given_time: need(value.given_time),
    ai_suggested: value.ai_suggested === true,
  };
}

function question(value: unknown): OfficeQuestion {
  if (!isObject(value)) throw new AiOfficeRequestError();
  const status = oneOf(value.status, ["ANSWERED", "NO_ANSWER", "WAITING"]);
  if (status === null) throw new AiOfficeRequestError();
  return {
    time: need(value.time),
    area: need(value.area),
    employee: need(value.employee),
    employee_km: text(value.employee_km) ?? need(value.employee),
    question_en: need(value.question_en),
    question_km: text(value.question_km) ?? need(value.question_en),
    status,
    answer: oneOf(value.answer, ["YES", "NO", "TEXT"]),
    note: text(value.note),
    answered_time: text(value.answered_time),
    unit: text(value.unit),
    unit_id: text(value.unit_id),
    problem_report: text(value.problem_report),
    problem_report_id: text(value.problem_report_id),
  };
}

function handover(value: unknown): OfficeHandover {
  if (!isObject(value)) throw new AiOfficeRequestError();
  return {
    time: need(value.time),
    source: need(value.source),
    who_en: need(value.who_en),
    who_km: text(value.who_km) ?? need(value.who_en),
    summary: need(value.summary),
    sent_to: Array.isArray(value.sent_to)
      ? value.sent_to.filter((name): name is string => typeof name === "string")
      : [],
    to_manager: value.to_manager === true,
    answered_by: text(value.answered_by),
    answered_by_km: text(value.answered_by_km),
    answered_time: text(value.answered_time),
    status: value.status === "ANSWERED" ? "ANSWERED" : "WAITING",
  };
}

function faq(value: unknown): OfficeFaq {
  if (!isObject(value) || typeof value.number !== "number") {
    throw new AiOfficeRequestError();
  }
  return {
    number: value.number,
    time: need(value.time),
    for_bots: oneOf(value.for_bots, ["BOTH", "TENANT", "CUSTOMER"]) ?? "BOTH",
    question_en: need(value.question_en),
    question_km: need(value.question_km),
    answer_en: need(value.answer_en),
    answer_km: need(value.answer_km),
    decision: oneOf(value.decision, ["ADDED", "NO", "NOT_DECIDED"]),
    chat_role: oneOf(value.chat_role, ["OWNER", "MANAGER", "OFFICE"]),
    decided_by: text(value.decided_by),
    decided_time: text(value.decided_time),
    faq_number: typeof value.faq_number === "number" ? value.faq_number : null,
    open: value.open === true,
  };
}

export function aiOfficeDay(value: unknown): AiOfficeDay {
  if (
    !isObject(value) ||
    typeof value.day !== "string" ||
    !DAY.test(value.day) ||
    typeof value.today !== "string" ||
    !DAY.test(value.today)
  ) {
    throw new AiOfficeRequestError();
  }
  return {
    day: value.day,
    today: value.today,
    can_give: value.can_give === true,
    can_faq: value.can_faq === true,
    staff: list(value.staff, staffCard),
    suggestions: list(value.suggestions, suggestion),
    tasks: list(value.tasks, task),
    questions: list(value.questions, question),
    handovers: Array.isArray(value.handovers)
      ? value.handovers.map(handover)
      : [],
    faq: Array.isArray(value.faq) ? value.faq.map(faq) : null,
  };
}

function reportItem(value: unknown): ReportItem {
  if (!isObject(value)) throw new AiOfficeRequestError();
  const topic = oneOf(value.topic, REPORT_TOPICS);
  const body_en = text(value.body_en);
  const body_km = text(value.body_km);
  if (topic === null || (body_en === null && body_km === null)) {
    throw new AiOfficeRequestError();
  }
  return {
    id: need(value.id),
    topic,
    kind: need(value.kind),
    day: need(value.day),
    time: need(value.time),
    body_en,
    body_km,
  };
}

export function reportsPage(value: unknown): ReportsPage {
  if (
    !isObject(value) ||
    typeof value.today !== "string" ||
    !DAY.test(value.today) ||
    (value.day !== null &&
      (typeof value.day !== "string" || !DAY.test(value.day)))
  ) {
    throw new AiOfficeRequestError();
  }
  const counts: Partial<Record<ReportTopic, number>> = {};
  if (isObject(value.counts)) {
    for (const topic of REPORT_TOPICS) {
      const found = value.counts[topic];
      if (typeof found === "number") counts[topic] = found;
    }
  }
  return {
    day: value.day,
    today: value.today,
    search: text(value.search),
    counts,
    // A topic this screen does not know yet (a newer server) is left out, not an error.
    items: list(value.items, (item) => item).flatMap((item) =>
      isObject(item) && oneOf(item.topic, REPORT_TOPICS) === null
        ? []
        : [reportItem(item)],
    ),
  };
}

export function taskChoices(value: unknown): TaskChoices {
  if (
    !isObject(value) ||
    typeof value.day !== "string" ||
    typeof value.today !== "string"
  ) {
    throw new AiOfficeRequestError();
  }
  return {
    day: value.day,
    today: value.today,
    people: list(value.people, (item) => {
      if (!isObject(item)) throw new AiOfficeRequestError();
      return {
        employee_id: need(item.employee_id),
        name: need(item.name),
        job: text(item.job),
        job_km: text(item.job_km),
      };
    }),
    units: list(value.units, (item) => {
      if (!isObject(item)) throw new AiOfficeRequestError();
      return { unit_id: need(item.unit_id), number: need(item.number) };
    }),
    problem_reports: list(value.problem_reports, (item) => {
      if (!isObject(item)) throw new AiOfficeRequestError();
      return {
        problem_report_id: need(item.problem_report_id),
        number: need(item.number),
        unit: text(item.unit),
        type_en: text(item.type_en),
        type_km: text(item.type_km),
        urgent: item.urgent === true,
      };
    }),
  };
}

function base(propertyId: string): string {
  return `/properties/${encodeURIComponent(propertyId)}/ai-office`;
}

function result(data: Record<string, unknown>): string {
  return need(data.result);
}

export const aiOfficeApi: AiOfficeApi = {
  async day(propertyId, day) {
    const query =
      day === null ? "" : `?${new URLSearchParams({ day }).toString()}`;
    return aiOfficeDay(
      await request(`${base(propertyId)}${query}`, { method: "GET" }),
    );
  },
  async reports(propertyId, query) {
    const params = new URLSearchParams();
    if (query.search !== null) {
      params.set("q", query.search);
    } else if (query.day !== null) {
      params.set("day", query.day);
    }
    if (query.topic !== null) params.set("topic", query.topic);
    const found = params.toString();
    return reportsPage(
      await request(`${base(propertyId)}/reports${found ? `?${found}` : ""}`, {
        method: "GET",
      }),
    );
  },
  async choices(propertyId, day) {
    const query = new URLSearchParams({ day }).toString();
    return taskChoices(
      await request(`${base(propertyId)}/task-choices?${query}`, {
        method: "GET",
      }),
    );
  },
  async give(propertyId, newTask) {
    const data = await post(`${base(propertyId)}/tasks`, newTask);
    const found = result(data);
    if (found !== "GIVEN" && found !== "ALREADY") {
      throw new AiOfficeRequestError();
    }
    return { result: found, number: need(data.number) };
  },
  async decide(propertyId, number, choice) {
    return result(
      await post(
        `${base(propertyId)}/suggestions/${String(number)}/decision`,
        choice,
      ),
    );
  },
  async faqDecide(propertyId, number, decision) {
    return result(
      await post(`${base(propertyId)}/faq/${String(number)}/decision`, {
        decision,
      }),
    );
  },
};

/** "2026-11-29" moved by `days` (whole days, no time zone). */
export function addDays(day: string, days: number): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const moved = new Date(Date.UTC(year, month - 1, date + days));
  return moved.toISOString().slice(0, 10);
}
