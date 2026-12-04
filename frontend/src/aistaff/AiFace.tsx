// AI staff design PR 1 (DL-366, mock-up 04/12/2026): what every AI staff screen shows the same
// way. Each AI has its own face, a rounded square in its own colour with two eyes and a smile, so
// the Owner tells the four apart at a glance (the old screens showed one robot icon for all).
// And each AI has one status word with a dot: Working, Near limit (80% of this month's limit or
// more), Limit reached (100%) or Off. The face is beside the AI's name, so screen readers skip it.

import type { Language } from "../signInText";
import "./aiStaff.css";

export type AiStaffId =
  | "AI_MANAGER"
  | "TENANT_HELPER"
  | "FRONT_DESK_AI"
  | "ACCOUNTANT_AI";

export type AiStatusCode = "WORKING" | "NEAR_LIMIT" | "LIMIT" | "OFF";

/** Near limit from this share of the monthly limit (the old cards' amber bar, also 80%). */
export const NEAR_LIMIT_PERCENT = 80;

/** The status of an AI: Off when the Owner turned it off, else by this month's use. */
export function aiStatus(
  enabled: boolean,
  monthUsedPercent: number | null,
): AiStatusCode {
  if (!enabled) return "OFF";
  if (monthUsedPercent === null) return "WORKING";
  if (monthUsedPercent >= 100) return "LIMIT";
  if (monthUsedPercent >= NEAR_LIMIT_PERCENT) return "NEAR_LIMIT";
  return "WORKING";
}

// The Khmer of Working and Near limit is the mock-up's (KhmerTeam board); it needs the native
// check with the rest of the AI staff words.
const STATUS_TEXT: Record<AiStatusCode, readonly [string, string]> = {
  WORKING: ["Working", "កំពុងធ្វើការ"],
  NEAR_LIMIT: ["Near limit", "ជិតដល់កម្រិត"],
  LIMIT: ["Limit reached", "ដល់កម្រិតហើយ"],
  OFF: ["Off", "បិទ"],
};

const STATUS_TONE: Record<AiStatusCode, "ok" | "warn" | "err" | "neutral"> = {
  WORKING: "ok",
  NEAR_LIMIT: "warn",
  LIMIT: "err",
  OFF: "neutral",
};

export function aiStatusText(language: Language, code: AiStatusCode): string {
  return STATUS_TEXT[code][language === "km" ? 1 : 0];
}

/** The AI's face: 24 px in lists, 40 px on cards, 56 px in a page head. */
export function AiFace({
  staff,
  size = 24,
}: {
  staff: AiStaffId;
  size?: 24 | 40 | 56;
}) {
  return (
    <svg
      aria-hidden="true"
      className="ais-face"
      data-staff={staff}
      focusable="false"
      height={size}
      viewBox="0 0 44 44"
      width={size}
    >
      <rect height="44" rx="12" width="44" />
      <circle className="ais-eye" cx="16" cy="19" r="3" />
      <circle className="ais-eye" cx="28" cy="19" r="3" />
      <path className="ais-smile" d="M14 27c4 4 12 4 16 0" />
    </svg>
  );
}

/** The status chip: a dot and one word. */
export function AiStatus({
  language,
  code,
}: {
  language: Language;
  code: AiStatusCode;
}) {
  return (
    <span
      className={`ui-chip ${STATUS_TONE[code]} ais-status`}
      data-status={code}
    >
      <span aria-hidden="true" className="ais-dot" />
      {aiStatusText(language, code)}
    </span>
  );
}
