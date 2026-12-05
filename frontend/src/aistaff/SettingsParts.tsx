// AI staff design PR 6 (DL-370, mock-up 04/12/2026, board "Tenant helper: Settings"): calmer
// settings. Each AI's settings are short sections with a heading (Answers, Money limit…). A
// number shows its unit and, once changed, what it was. The reason box shows only after a
// change, with a Save bar that says how many changes are not saved, and Cancel. Saving one
// section sends every other value as it was read, so nothing else changes; the other sections
// keep their unsaved changes. The save is the AI's settings save as before (the version read,
// the reason, 412 when someone saved first); the server checks every value and right again.

import { type ReactNode, useState } from "react";

import { FieldError } from "../settings/BusinessTab";
import { Icon } from "../shell/icons";
import type { Language } from "../signInText";
import { NEAR_LIMIT_PERCENT } from "./AiFace";
import { ast } from "./text";

type Problems<K extends string> = Partial<Record<K | "reason", string>>;

/** How the card saves and explains a failed save. */
export interface SectionsSetup<Card, K extends string, S extends string> {
  /** Every value of the settings, as text, from the settings as read. */
  fieldsOf: (card: Card) => Record<K, string>;
  /** The values each section shows and saves. A value in no section (on or off) is sent as read. */
  sections: Record<S, readonly K[]>;
  /** The wrong values of a section, each with its line; an empty object when all are right. */
  check: (section: S, fields: Record<K, string>) => Partial<Record<K, string>>;
  /** Saves every value; throws when the server refuses. */
  save: (fields: Record<K, string>, reason: string) => Promise<Card>;
  reread: () => Promise<Card>;
  /** The line for a failed save, and whether someone saved first (then the card reads again). */
  failure: (error: unknown) => { text: string; changed: boolean };
  /** The card could not be read again after someone saved first. */
  lost: () => void;
}

export interface Sections<K extends string, S extends string> {
  value: (key: K) => string;
  set: (key: K, value: string) => void;
  /** The value as read, while the box holds another; else null. */
  was: (key: K) => string | null;
  changes: (section: S) => number;
  reason: (section: S) => string;
  setReason: (section: S, text: string) => void;
  error: (section: S, key: K | "reason") => string | null;
  problem: (section: S) => string | null;
  saved: (section: S) => boolean;
  busy: (section: S) => boolean;
  cancel: (section: S) => void;
  submit: (section: S) => Promise<void>;
}

export function useSections<Card, K extends string, S extends string>(
  card: Card,
  setCard: (card: Card) => void,
  setup: SectionsSetup<Card, K, S>,
): Sections<K, S> {
  const [edits, setEdits] = useState<ReadonlyMap<K, string>>(new Map());
  const [reasons, setReasons] = useState<Partial<Record<S, string>>>({});
  const [errors, setErrors] = useState<Partial<Record<S, Problems<K>>>>({});
  const [problems, setProblems] = useState<Partial<Record<S, string | null>>>(
    {},
  );
  const [saved, setSaved] = useState<S | null>(null);
  const [busy, setBusy] = useState<S | null>(null);
  const base = setup.fieldsOf(card);

  function value(key: K): string {
    return edits.get(key) ?? base[key];
  }

  function changed(key: K): boolean {
    const edit = edits.get(key);
    return edit !== undefined && edit !== base[key];
  }

  function changes(section: S): number {
    return setup.sections[section].filter(changed).length;
  }

  function cancel(section: S) {
    setEdits((now) => {
      const next = new Map(now);
      for (const key of setup.sections[section]) next.delete(key);
      return next;
    });
    setReasons((now) => ({ ...now, [section]: "" }));
    setErrors((now) => ({ ...now, [section]: {} }));
    setProblems((now) => ({ ...now, [section]: null }));
  }

  async function submit(section: S) {
    const fields = { ...base };
    for (const key of setup.sections[section]) fields[key] = value(key);
    const found: Problems<K> = {};
    const wrong: Partial<Record<K, string>> = setup.check(section, fields);
    for (const key of setup.sections[section]) {
      const line = wrong[key];
      if (line !== undefined) found[key] = line;
    }
    const reason = (reasons[section] ?? "").trim();
    // The words are the section's own (SettingsSection), in the reader's language.
    if (reason === "") found.reason = "missing";
    setErrors((now) => ({ ...now, [section]: found }));
    setProblems((now) => ({ ...now, [section]: null }));
    if (Object.keys(found).length > 0) return;
    setBusy(section);
    try {
      const next = await setup.save(fields, reason);
      setCard(next);
      cancel(section);
      setSaved(section);
    } catch (error) {
      const failed = setup.failure(error);
      setProblems((now) => ({ ...now, [section]: failed.text }));
      if (failed.changed) {
        try {
          setCard(await setup.reread());
        } catch {
          setup.lost();
        }
      }
    } finally {
      setBusy(null);
    }
  }

  return {
    value,
    set: (key, text) => {
      setEdits((now) => new Map(now).set(key, text));
      setSaved(null);
    },
    was: (key) => (changed(key) ? base[key] : null),
    changes,
    reason: (section) => reasons[section] ?? "",
    setReason: (section, text) => {
      setReasons((now) => ({ ...now, [section]: text }));
    },
    error: (section, key) => errors[section]?.[key] ?? null,
    problem: (section) => problems[section] ?? null,
    saved: (section) => saved === section,
    busy: (section) => busy === section,
    cancel,
    submit,
  };
}

/** One short section of an AI's settings with its own Save bar. */
export function SettingsSection<K extends string, S extends string>({
  language,
  id,
  section,
  title,
  form,
  savedText,
  children,
}: {
  language: Language;
  id: string;
  section: S;
  title: string;
  form: Sections<K, S>;
  /** The line once saved, when the section says more than "Saved. It works at once." */
  savedText?: string;
  children: ReactNode;
}) {
  const count = form.changes(section);
  const reasonError = form.error(section, "reason");
  const problem = form.problem(section);
  return (
    <section aria-labelledby={`${id}-title`} className="ui-card ais-sec">
      <h2 id={`${id}-title`}>{title}</h2>
      <form
        className="ui-formpage ui-form ais-sec-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void form.submit(section);
        }}
      >
        {children}
        {count > 0 && (
          <div className="ui-field">
            <label htmlFor={`${id}-reason`}>
              {ast(language, "reason")}{" "}
              <span className="req">{ast(language, "required")}</span>
            </label>
            <textarea
              aria-describedby={
                reasonError === null
                  ? `${id}-reason-help`
                  : `${id}-reason-help ${id}-reason-e`
              }
              aria-invalid={reasonError !== null}
              autoComplete="off"
              id={`${id}-reason`}
              maxLength={500}
              onChange={(event) => {
                form.setReason(section, event.target.value);
              }}
              rows={2}
              value={form.reason(section)}
            />
            <p className="help" id={`${id}-reason-help`}>
              {ast(language, "reason_kept")}
            </p>
            <FieldError
              id={`${id}-reason-e`}
              text={
                reasonError === null ? null : ast(language, "reason_missing")
              }
            />
          </div>
        )}
        {problem !== null && (
          <p className="ui-error" role="alert">
            {problem}
          </p>
        )}
        {form.saved(section) && (
          <div className="ui-notice info" role="status">
            <Icon name="check" />
            <p>{savedText ?? ast(language, "sec_saved")}</p>
          </div>
        )}
        {count > 0 && (
          <div className="ais-savebar">
            <span className="ais-unsaved" role="status">
              {count === 1
                ? ast(language, "unsaved_one")
                : ast(language, "unsaved_many", count)}
            </span>
            <button
              className="ui-btn"
              disabled={form.busy(section)}
              onClick={() => {
                form.cancel(section);
              }}
              type="button"
            >
              {ast(language, "cancel")}
            </button>
            <button
              className="ui-btn primary"
              disabled={form.busy(section)}
              type="submit"
            >
              {ast(language, form.busy(section) ? "saving" : "save")}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}

/** A value with its unit after it ("answers per tenant a day"), "$" before money, and what it
 *  was once it is changed. */
export function UnitField<K extends string, S extends string>({
  language,
  id,
  section,
  name,
  label,
  form,
  unit,
  money = false,
  time = false,
  help,
}: {
  language: Language;
  id: string;
  section: S;
  name: K;
  label: string;
  form: Sections<K, S>;
  unit?: string;
  money?: boolean;
  time?: boolean;
  help?: ReactNode;
}) {
  const error = form.error(section, name);
  const was = form.was(name);
  const described = [
    unit === undefined ? null : `${id}-unit`,
    help === undefined ? null : `${id}-help`,
    error === null ? null : `${id}-e`,
  ].filter((part) => part !== null);
  const input = (
    <input
      aria-describedby={
        described.length === 0 ? undefined : described.join(" ")
      }
      aria-invalid={error !== null}
      autoComplete="off"
      id={id}
      inputMode={time ? undefined : money ? "decimal" : "numeric"}
      onChange={(event) => {
        form.set(name, event.target.value);
      }}
      type={time ? "time" : "text"}
      value={form.value(name)}
    />
  );
  return (
    <div className="ui-field">
      <label htmlFor={id}>{label}</label>
      <div className="ais-unitrow">
        {money ? (
          <div className="ui-money ais-short">
            <span aria-hidden="true">$</span>
            {input}
          </div>
        ) : (
          <div className="ais-short">{input}</div>
        )}
        {unit !== undefined && (
          <span className="ais-unit" id={`${id}-unit`}>
            {unit}
          </span>
        )}
        {was !== null && (
          <span className="ui-chip neutral">
            {ast(language, "was", money ? `$${was}` : was)}
          </span>
        )}
      </div>
      {help !== undefined && (
        <p className="help" id={`${id}-help`}>
          {help}
        </p>
      )}
      <FieldError id={`${id}-e`} text={error} />
    </div>
  );
}

/** The month's cost against the limit, as a bar and the AI's own line, under the Money limit. */
export function UsedBar({ percent, text }: { percent: number; text: string }) {
  const status =
    percent >= 100
      ? "LIMIT"
      : percent >= NEAR_LIMIT_PERCENT
        ? "NEAR_LIMIT"
        : "WORKING";
  return (
    <div className="ais-used">
      <div aria-hidden="true" className="ais-meter" data-status={status}>
        <span style={{ width: `${String(Math.min(100, percent))}%` }} />
      </div>
      <p className="help">{text}</p>
    </div>
  );
}
