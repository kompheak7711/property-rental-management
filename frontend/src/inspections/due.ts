// DL-340 (owner 04/12/2026, "Full redesign"): what the Inspections page lists as due. A Lease
// that starts or ends from 7 days ago to 7 days ahead and has no live Joint Inspection of that
// kind is due. Display only: the server checks every rule again when one is started.

import type { JointKind } from "../joint/jointClient";
import type { InspectionLeaseRow } from "../problems/problemsClient";
import type { Language } from "../signInText";

/** How many days before and after a Lease starts or ends it stays on the Due list. */
export const DUE_WINDOW_DAYS = 7;

export type DueWhen = "late" | "today" | "soon";

export interface DueItem {
  lease: InspectionLeaseRow;
  kind: JointKind;
  /** The day the Lease starts (move-in) or ends (move-out), "2026-12-04". */
  day: string;
  when: DueWhen;
}

function dayNumber(day: string): number {
  const [year = 0, month = 1, date = 1] = day
    .slice(0, 10)
    .split("-")
    .map(Number);
  return Date.UTC(year, month - 1, date) / 86_400_000;
}

/** Whole days from `today` to `day`: negative before, 0 the same day. */
export function daysFrom(today: string, day: string): number {
  return dayNumber(day) - dayNumber(today);
}

export function dueList(
  leases: readonly InspectionLeaseRow[],
  today: string,
): DueItem[] {
  const found: DueItem[] = [];
  const add = (lease: InspectionLeaseRow, kind: JointKind, day: string) => {
    const away = daysFrom(today, day);
    if (Math.abs(away) > DUE_WINDOW_DAYS) return;
    found.push({
      lease,
      kind,
      day,
      when: away < 0 ? "late" : away === 0 ? "today" : "soon",
    });
  };
  for (const lease of leases) {
    // A renewal follows a Lease the tenant already lives under: no move-in check.
    if (lease.status === "SIGNED" && !lease.renewal && lease.move_in === null)
      add(lease, "MOVE_IN", lease.start_date);
    // A renewed Lease goes on under the next one: no move-out check.
    if (!lease.renewed && lease.move_out === null)
      add(lease, "MOVE_OUT", lease.move_out_date);
  }
  return found.sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      a.lease.unit_number.localeCompare(b.lease.unit_number),
  );
}

const WEEKDAYS: Record<Language, readonly string[]> = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  km: ["អាទិត្យ", "ច័ន្ទ", "អង្គារ", "ពុធ", "ព្រហស្បតិ៍", "សុក្រ", "សៅរ៍"],
};

/** "2026-12-02" as "Wed 02/12", short enough for a list row. */
export function shortDay(language: Language, day: string): string {
  const weekday = new Date(dayNumber(day) * 86_400_000).getUTCDay();
  const [, month = "", date = ""] = day.slice(0, 10).split("-");
  return `${WEEKDAYS[language][weekday] ?? ""} ${date}/${month}`;
}
