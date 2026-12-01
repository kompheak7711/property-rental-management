// R1 (DL-297): the parts of the Problem reports page that its list, detail, New Problem report
// and Monthly report share, kept out of ProblemReportsPage.tsx so no part imports the page.

import type { ShellIcon } from "../shell/icons";
import { Chip, type Tone } from "../shell/ui";
import type { Language } from "../signInText";
import type {
  ProblemReport,
  ProblemStatus,
  ProblemType,
} from "./problemsClient";
import { pt } from "./text";

const CHIPS: Record<ProblemStatus, Tone> = {
  RECEIVED: "warn",
  PLANNED: "info",
  CHECKED: "info",
  WAITING_TENANT: "warn",
  REPAIR_PLANNED: "info",
  WAITING_PARTS: "warn",
  DONE: "ok",
  CLOSED: "neutral",
  NOT_ACCEPTED: "neutral",
  JOINED: "neutral",
};

export function StatusChip({
  language,
  state,
}: {
  language: Language;
  state: ProblemStatus;
}) {
  return <Chip tone={CHIPS[state]}>{pt(language, `st_${state}`)}</Chip>;
}

/** The line icon of a problem type; a type without its own icon shows the wrench. */
export function typeIcon(type: Pick<ProblemType, "icon">): ShellIcon {
  const icons: Record<string, ShellIcon> = {
    drop: "drop",
    zap: "zap",
    lock: "lock",
    flame: "alert",
    window: "door",
  };
  return icons[type.icon] ?? "wrench";
}

export function typeName(language: Language, type: ProblemType): string {
  return language === "km" && type.name_kh !== null
    ? type.name_kh
    : type.name_en;
}

/** "B101 · Bedroom 1", or the shared place and floor. */
export function whereText(language: Language, report: ProblemReport): string {
  if (report.kind === "UNIT") {
    const place =
      report.place === null
        ? null
        : `${
            language === "km" && report.place.name_kh !== null
              ? report.place.name_kh
              : report.place.name_en
          } ${String(report.place.number)}`;
    return [report.unit_number, place].filter(Boolean).join(" · ");
  }
  const shared =
    report.problem_place === null
      ? ""
      : language === "km" && report.problem_place.name_kh !== null
        ? report.problem_place.name_kh
        : report.problem_place.name_en;
  return [
    shared,
    // Property fix 3 (owner 14/11/2026): a floor typed as a name ("Floor 3") shows as typed,
    // so it never reads "floor Floor 3"; a bare number gets the word.
    report.floor === null
      ? null
      : /^\d+$/.test(report.floor.trim())
        ? pt(language, "floor", report.floor.trim())
        : report.floor,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** How long ago, as "35 min", "2 h 5 min" or "3 d 4 h". */
export function ageText(language: Language, since: string, now: Date): string {
  const minutes = Math.max(
    0,
    Math.floor((now.getTime() - new Date(since).getTime()) / 60000),
  );
  if (minutes < 60) return pt(language, "w_m", minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return pt(language, "w_hm", hours, minutes % 60);
  return pt(language, "w_dh", Math.floor(hours / 24), hours % 24);
}

export const CLOSED: readonly ProblemStatus[] = [
  "DONE",
  "CLOSED",
  "NOT_ACCEPTED",
];

export function isOpen(report: ProblemReport): boolean {
  return !CLOSED.includes(report.state) && report.state !== "JOINED";
}
