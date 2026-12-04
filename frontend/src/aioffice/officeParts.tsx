// AI staff design PR 2 (DL-366): the parts the AI team page and its lists share, moved out of
// AiOfficePage.tsx: the AI staff pages, each AI's day in one line, names, times and the record
// links under a line.

import { dayText } from "../shell/format";
import { hashForPage, type PageId } from "../shell/navigation";
import type { Language } from "../signInText";
import type { AiStaffCard } from "./aiOfficeClient";
import { aot, hasAoText } from "./text";

export const HISTORY_PAGE: Record<AiStaffCard["staff"], PageId> = {
  AI_MANAGER: "aihistory",
  TENANT_HELPER: "helperhistory",
  FRONT_DESK_AI: "deskhistory",
  ACCOUNTANT_AI: "accountanthistory",
};

/** The count lines of each AI staff card, in the mock-up's order. */
export const COUNT_KEYS: Record<AiStaffCard["staff"], readonly string[]> = {
  AI_MANAGER: [
    "reviews",
    "suggestions",
    "questions",
    "warnings",
    "answers",
    "faq",
  ],
  TENANT_HELPER: ["answers", "handovers"],
  FRONT_DESK_AI: ["answers", "requests", "handovers"],
  ACCOUNTANT_AI: ["bills_read", "bills_not_read"],
};

/** The lists of a day on the AI team page, one shown at a time. */
export type OfficeView =
  | "suggestions"
  | "tasks"
  | "questions"
  | "handovers"
  | "faq"
  | "reports";

export function countText(
  language: Language,
  key: string,
  value: number,
): string {
  const one = `n_${key}_1`;
  const many = `n_${key}`;
  if (value === 1 && hasAoText(one)) return aot(language, one);
  return hasAoText(many)
    ? aot(language, many, value)
    : `${key} ${String(value)}`;
}

/** The day's work as one short line ("2 reviews · 5 suggestions"); zero counts left out, and
 *  the count the AI team card shows as its big number (`skip`). */
export function staffWork(
  language: Language,
  card: AiStaffCard,
  skip: string | null = null,
): string {
  const parts = COUNT_KEYS[card.staff]
    .filter((key) => key !== skip && (card.counts[key] ?? 0) > 0)
    .map((key) => countText(language, key, card.counts[key] ?? 0));
  const books = card.books;
  if (books !== null) {
    if (books.status === "ASKING") parts.push(aot(language, "books_running"));
    else if (books.status === "NO_AI") parts.push(aot(language, "books_no_ai"));
    else if (books.status === "FAILED")
      parts.push(aot(language, "books_failed"));
    else if (books.fix + books.check > 0)
      parts.push(aot(language, "books_found", books.fix, books.check));
    else parts.push(aot(language, "books_ok"));
  }
  return parts.length === 0 ? aot(language, "st_nothing") : parts.join(" · ");
}

export function name(language: Language, en: string | null, km: string | null) {
  return (language === "km" ? km : en) ?? en ?? km ?? "";
}

/** "07:42", or "28/11/2026 07:42" when it happened on another day than the page's. */
export function whenOn(
  day: string,
  on: string | null,
  time: string | null,
): string {
  if (time === null) return "";
  return on === null || on === day ? time : `${dayText(on)} ${time}`;
}

export function RecordLinks({
  language,
  unit,
  unitId,
  report,
  reportId,
}: {
  language: Language;
  unit: string | null;
  unitId: string | null;
  report: string | null;
  reportId: string | null;
}) {
  if (unitId === null && reportId === null) return null;
  return (
    <span className="ui-sub2 ao-links">
      {reportId !== null && report !== null && (
        <a
          className="ui-no ui-num"
          href={hashForPage("problems", `pr:${reportId}`)}
        >
          {report}
        </a>
      )}
      {unitId !== null && unit !== null && (
        <a className="ui-no ui-num" href={hashForPage("units", unitId)}>
          {aot(language, "ln_unit", unit)}
        </a>
      )}
    </span>
  );
}
