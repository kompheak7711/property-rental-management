// R8 (DL-322): the Visit request words the list and the request dialog share, moved word for word
// from TelegramPages.tsx.

import { dayText } from "../shell/format";
import { type Tone } from "../shell/ui";
import { type Language } from "../signInText";
import { type VisitInquiry, type VisitRequest } from "./telegramClient";
import { hasText, tt } from "./text";

// ---------------------------------------------------------------- Visit requests

export function contactBy(language: Language, inquiry: VisitInquiry): string {
  const key = `ch_${inquiry.contact_by}`;
  return hasText(key) ? tt(language, key) : inquiry.contact_by;
}

export function unitTypeName(
  language: Language,
  inquiry: VisitInquiry,
): string {
  const name = language === "km" ? inquiry.unit_type_km : inquiry.unit_type_en;
  return name ?? inquiry.unit_type;
}

export function moveIn(language: Language, inquiry: VisitInquiry): string {
  if (inquiry.move_in_month === null) return tt(language, "vr_later");
  const [year = "", month = ""] = inquiry.move_in_month.split("-");
  return `${month}/${year}`;
}

export function prefers(language: Language, inquiry: VisitInquiry): string {
  if (inquiry.visit_on === null) return tt(language, "vr_no_day");
  const key = `part_${inquiry.visit_part ?? ""}`;
  const part = hasText(key) ? tt(language, key) : "";
  return part === ""
    ? dayText(inquiry.visit_on)
    : `${dayText(inquiry.visit_on)}, ${part}`;
}

export function statusName(language: Language, status: string): string {
  const key = `vst_${status}`;
  return hasText(key) ? tt(language, key) : status;
}

/** The status a person sees: Late, Cancelled (closed by the customer) or the status. */
export function shownStatus(request: VisitRequest): string {
  if (request.late) return "LATE";
  if (request.status === "CLOSED" && request.reason === "CANCELLED")
    return "CANCELLED";
  return request.status;
}

export function statusTone(status: string): Tone {
  if (status === "LATE") return "err";
  if (status === "NEW") return "info";
  if (status === "VISITED" || status === "RESERVED") return "ok";
  if (["CLOSED", "CANCELLED", "SPAM", "NO_SHOW"].includes(status))
    return "neutral";
  return "warn";
}

export function textOf(
  language: Language,
  prefix: string,
  code: string,
): string {
  const key = `${prefix}${code}`;
  return hasText(key) ? tt(language, key) : code;
}

export function waited(language: Language, request: VisitRequest): string {
  if (request.status !== "NEW") return tt(language, "vr_answered");
  const minutes = request.waiting_minutes;
  return tt(language, "vr_wait_hm", Math.floor(minutes / 60), minutes % 60);
}

/** "Saturday 07/11/2026" in the language given, from "YYYY-MM-DD". */
function visitDay(language: Language, day: string): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
  const name = textOf(language, "wd_", String(weekday === 0 ? 7 : weekday));
  return `${name} ${dayText(day)}`;
}

export function visitText(language: Language, local: string): string {
  const [day = "", time = ""] = local.split("T");
  return `${visitDay(language, day)} ${time}`;
}

/** The words to send by hand, in the customer's language. */
export function handWords(
  request: VisitRequest,
  what: string,
  address: string,
): string {
  const language: Language = request.language === "km" ? "km" : "en";
  const [day = "", time = ""] = (request.visit_local ?? "").split("T");
  return what === "REMINDER"
    ? tt(language, "msg_rem", visitDay(language, day), time)
    : tt(
        language,
        "msg_conf",
        visitDay(language, day),
        time,
        address,
        request.visit_staff ?? "",
      );
}

export function isOpen(request: VisitRequest): boolean {
  return !["CLOSED", "SPAM", "RESERVED"].includes(request.status);
}
