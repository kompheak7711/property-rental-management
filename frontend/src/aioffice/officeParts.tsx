// AI staff design PR 2 (DL-366): the parts the AI team page and its lists share, moved out of
// AiOfficePage.tsx: each AI's day in one line, names, times and the record links under a line.
// The addresses of the AI pages are in aistaff/aiPages.ts (DL-367). AI staff design PR 4
// (DL-368): the Books check line and the words for a refused or failed decision, shared with
// the AI Manager's Today tab.

import { dayText } from "../shell/format";
import { hashForPage } from "../shell/navigation";
import type { Language } from "../signInText";
import {
  type AiStaffCard,
  type BooksCheck,
  AiOfficeForbiddenError,
  AiOfficeInvalidError,
} from "./aiOfficeClient";
import { aot, hasAoText } from "./text";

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
  if (card.books !== null) parts.push(booksText(language, card.books));
  return parts.length === 0 ? aot(language, "st_nothing") : parts.join(" · ");
}

/** The Accountant AI's night Books check in one line. */
export function booksText(language: Language, books: BooksCheck): string {
  if (books.status === "ASKING") return aot(language, "books_running");
  if (books.status === "NO_AI") return aot(language, "books_no_ai");
  if (books.status === "FAILED") return aot(language, "books_failed");
  if (books.fix + books.check > 0)
    return aot(language, "books_found", books.fix, books.check);
  return aot(language, "books_ok");
}

/** Why the server did not take a decision on a suggestion or an FAQ suggestion. */
export function refusedText(language: Language, code: string): string {
  const key = `sg_r_${code}`;
  return aot(language, hasAoText(key) ? key : "sg_r_other");
}

/** A decision that failed: no right, refused, or no connection. */
export function actFailedText(language: Language, error: unknown): string {
  if (error instanceof AiOfficeForbiddenError)
    return aot(language, "ao_forbidden");
  if (error instanceof AiOfficeInvalidError)
    return refusedText(language, error.code.replace(/^AI_OFFICE_/, ""));
  return aot(language, "ao_failed");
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
