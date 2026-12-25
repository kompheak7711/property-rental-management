// HRIS phase 6: small pieces the four HR screens share. The server checks every right, rule
// and amount again, so these only help the person type the right thing.

import "../shell/screens.css";
import "./hr.css";

import { type ReactNode, useId, useState } from "react";

import { isDay } from "../shell/DateInput";
import { todayInPhnomPenh, usdFromCents } from "../shell/format";
import { Icon } from "../shell/icons";
import type { Language } from "../signInText";
import { serverWords } from "../shell/serverText";
import { typedCents } from "../shell/typedAmount";
import { HrError, type Named, type ShiftCode } from "./hrClient";
import { codeText, ht, type HrTextKey } from "./text";

export function money(cents: number | null | undefined): string {
  return cents === null || cents === undefined ? "" : usdFromCents(cents);
}

/** The person's or thing's name in the chosen language; English when Khmer is empty. */
export function nameOf(language: Language, item: Named): string {
  return language === "km" && item.name_km.trim() !== ""
    ? item.name_km
    : item.name_en;
}

export function shiftText(language: Language, code: ShiftCode | null): string {
  return code === null ? "" : codeText(language, "sh_", code);
}

const CARETAKER_SHIFTS: readonly ShiftCode[] = [
  "MORNING",
  "AFTERNOON",
  "NIGHT",
];
const OFFICE_ONLY: readonly ShiftCode[] = ["OFFICE"];

/** The shifts a person can work: the caretaker's three, or office hours for any other job. */
export function shiftChoices(
  usesShifts: boolean | undefined,
): readonly ShiftCode[] {
  return usesShifts === true ? CARETAKER_SHIFTS : OFFICE_ONLY;
}

/** What the person sees when a command did not go through. */
export function failureText(language: Language, error: unknown): string {
  if (error instanceof HrError) {
    if (error.status === 403) return ht(language, "f_right");
    if (error.status === 404) return ht(language, "not_found");
    if ((error.status === 409 || error.status === 412) && error.detail === null)
      return ht(language, "f_stale");
    if (error.detail !== null && error.status !== null && error.status < 500)
      return ht(
        language,
        "f_refused",
        serverWords(language, { code: error.code, message: error.detail }),
      );
  }
  return ht(language, "f_failed");
}

/** One command at a time: busy while it runs, and the failure words when it fails. */
export function useHrBusy(language: Language): {
  busy: boolean;
  failure: string | null;
  setFailure: (text: string | null) => void;
  run: <T>(work: () => Promise<T>, done: (value: T) => void) => void;
} {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const run = <T,>(work: () => Promise<T>, done: (value: T) => void) => {
    setBusy(true);
    setFailure(null);
    work().then(
      (value) => {
        setBusy(false);
        done(value);
      },
      (error: unknown) => {
        setBusy(false);
        setFailure(failureText(language, error));
      },
    );
  };
  return { busy, failure, setFailure, run };
}

/** The message of each box that is wrong. */
export type Marks<Box extends string> = Partial<Record<Box, HrTextKey>>;

/**
 * The red marks of a form (UX-46). Only a press sets a mark. It goes as soon as its box is right,
 * without a new press, and while it stays its message says what is wrong now.
 * `problems` gives every box that is wrong now; `shown` holds the marks on the screen, for two
 * dates that cannot be compared while one of them is half typed.
 */
export function useMarks<Box extends string>(
  language: Language,
  problems: (shown?: Marks<Box>) => Marks<Box>,
): {
  wrong: Marks<Box>;
  /** Marks every wrong box; true when no box is wrong. */
  press: () => boolean;
  boxError: (box: Box) => string | null;
  /** The mark of an input, which points to the message of its `Field`. */
  marked: (
    box: Box,
    id: string,
  ) => { "aria-invalid"?: true; "aria-describedby"?: string };
} {
  const [marks, setMarks] = useState<Marks<Box>>({});
  const now = problems(marks);
  const boxes = Object.keys(marks) as Box[];
  const wrong: Marks<Box> = {};
  for (const box of boxes) if (now[box] !== undefined) wrong[box] = now[box];
  if (boxes.some((box) => wrong[box] !== marks[box])) setMarks(wrong);
  return {
    wrong,
    press: () => {
      const found = problems();
      setMarks(found);
      return Object.keys(found).length === 0;
    },
    boxError: (box) => {
      const key = wrong[box];
      return key === undefined ? null : ht(language, key);
    },
    marked: (box, id) =>
      wrong[box] === undefined
        ? {}
        : { "aria-invalid": true, "aria-describedby": `${id}-e` },
  };
}

export function Waiting({
  language,
  failed,
  onRetry,
}: {
  language: Language;
  failed: boolean;
  onRetry: () => void;
}) {
  if (!failed) {
    return (
      <p className="ui-muted" role="status">
        {ht(language, "loading")}
      </p>
    );
  }
  return (
    <div className="ui-notice warn" role="status">
      <Icon name="alert" />
      <p>{ht(language, "failed")}</p>
      <button className="ui-btn" onClick={onRetry} type="button">
        {ht(language, "retry")}
      </button>
    </div>
  );
}

export function NoProperty({ language }: { language: Language }) {
  return (
    <div className="ui-notice warn" role="status">
      <Icon name="alert" />
      <p>{ht(language, "no_property")}</p>
    </div>
  );
}

export function Done({ text }: { text: string | null }) {
  if (text === null) return null;
  return (
    <div className="ui-notice ok" role="status">
      <Icon name="check" />
      <p>{text}</p>
    </div>
  );
}

export function Failure({ text }: { text: string | null }) {
  if (text === null) return null;
  return (
    <p className="ui-error" role="alert">
      {text}
    </p>
  );
}

/** A labelled field; `note` is the small word after the label (Required or Optional). */
export function Field({
  id,
  label,
  note,
  help,
  error,
  children,
}: {
  id: string;
  label: string;
  note?: string;
  help?: string;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="ui-field">
      <label htmlFor={id}>
        {label}
        {note !== undefined && <span className="req">{note}</span>}
      </label>
      {children}
      {help !== undefined && help !== "" && (
        <p className="ui-muted" id={`${id}-h`}>
          {help}
        </p>
      )}
      {error !== undefined && error !== null && (
        <p className="ui-error" id={`${id}-e`}>
          {error}
        </p>
      )}
    </div>
  );
}

/** The reason box most HR steps need; the server refuses a step without one. */
export function ReasonField({
  id,
  language,
  value,
  onChange,
  optional = false,
  label,
  error = null,
}: {
  id: string;
  language: Language;
  value: string;
  onChange: (value: string) => void;
  optional?: boolean;
  label?: string;
  /** The message under the box, which is then marked wrong (UX-46). */
  error?: string | null;
}) {
  return (
    <div className="ui-field">
      <label htmlFor={id}>
        {label ?? ht(language, "reason")}
        <span className="req">
          {ht(language, optional ? "optional" : "required")}
        </span>
      </label>
      <textarea
        {...(error === null
          ? {}
          : { "aria-invalid": true, "aria-describedby": `${id}-e` })}
        id={id}
        maxLength={500}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        required={!optional}
        rows={2}
        value={value}
      />
      {error !== null && (
        <p className="ui-error" id={`${id}-e`}>
          {error}
        </p>
      )}
    </div>
  );
}

/** "120", "120.5" or "$1,200.00" in whole cents; null when it is 0 or not a clear amount
 * (DL-407). */
export function centsOf(typed: string): number | null {
  const cents = typedCents(typed, 7);
  return cents !== null && cents > 0 ? cents : null;
}

/** The most the server takes, $999,999.99: app.hr_cents in 20270430_300_hr_employees.py. */
const MOST_CENTS = 99_999_999;

/** What is wrong with a typed amount: too high, or not a clear amount above 0; else null. */
export function amountProblem(
  typed: string,
): "amount_high" | "amount_bad" | null {
  if ((typedCents(typed) ?? 0) > MOST_CENTS) return "amount_high";
  return centsOf(typed) === null ? "amount_bad" : null;
}

/** The latest day a form takes: the server's day when the page was read, or today in Phnom Penh by
 * the device's clock when that is later, so a page left open past midnight takes the new day. */
export function latestDay(today: string): string {
  const now = todayInPhnomPenh();
  return now > today ? now : today;
}

/** What is wrong with a day that cannot be later than today: not a real day, or too late. */
export function dayProblem(
  day: string,
  today: string,
): "day_bad" | "day_late" | null {
  if (!isDay(day)) return "day_bad";
  return day > latestDay(today) ? "day_late" : null;
}

/** A typed time "7:05" or "07:05" as "07:05"; null when it is not a time. */
export function clockOf(typed: string): string | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(typed.trim());
  if (match === null) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** "2026-11-04T07:05:00+07:00" as "07:05" in Phnom Penh. */
export function clockText(moment: string | null): string {
  if (moment === null) return "";
  const date = new Date(moment);
  if (Number.isNaN(date.getTime())) return moment;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

export function addDays(day: string, days: number): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + days))
    .toISOString()
    .slice(0, 10);
}

/** ISO weekday of a day: 1 Monday to 7 Sunday. */
export function weekdayOf(day: string): number {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

/** The first day of the month of `day`, and the month after it. */
export function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

export function nextMonth(day: string): string {
  const [year = 0, month = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
}

export function previousMonth(day: string): string {
  const [year = 0, month = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 10);
}

/** HR design (DL-355): two letters from the English name ("Keo Sophea" gives "KS"). */
export function initialsOf(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

/** HR design (DL-355): the person's initials in a circle; the same person keeps one colour.
 * `big` is the 72px circle at the top of an employee's page (DL-360). */
export function Initials({
  person,
  big = false,
}: {
  person: Named;
  big?: boolean;
}) {
  let sum = 0;
  for (const letter of person.name_en) sum += letter.charCodeAt(0);
  return (
    <span
      aria-hidden="true"
      className={`hr-av t${String(sum % 5)}${big ? " big" : ""}`}
    >
      {initialsOf(person.name_en)}
    </span>
  );
}

export { useCardLabels } from "../shell/cardLabels";

/** HR design 5 (DL-361): a page's business rule as one short line; More shows the full words,
 * which do not change. */
export function RuleLine({
  language,
  short,
  full,
}: {
  language: Language;
  short: string;
  full: readonly string[];
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="ui-card hr-rules">
      <p className="ui-muted ui-small">
        {short}{" "}
        <button
          aria-controls={id}
          aria-expanded={open}
          className="ui-btn link hr-more"
          onClick={() => {
            setOpen(!open);
          }}
          type="button"
        >
          {ht(language, open ? "rule_less" : "rule_more")}
        </button>
      </p>
      <div hidden={!open} id={id}>
        {full.map((words) => (
          <p className="ui-muted ui-small" key={words}>
            {words}
          </p>
        ))}
      </div>
    </div>
  );
}
