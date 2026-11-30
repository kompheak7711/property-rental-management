// AI Manager upgrade step 6 (DL-291, mock-up phase 4 "Settings · AI Manager"): the "Day review
// and needs attention" lines on the Owner's AI Manager card: the 18:00 day review time, the
// urgent repair warning time and the "needs attention" numbers, each one changeable within the
// ranges of migration 473. A change needs a reason and is saved with the version read (412 if
// someone saved first). The staff checklist time, the suggestions per review and the questions
// per employee stay as agreed (fixed in the reviews, step 2).

import { type FormEvent, useState } from "react";

import { FieldError } from "../settings/BusinessTab";
import { Icon } from "../shell/icons";
import type { Language } from "../signInText";
import {
  type AiManagerApi,
  type AiManagerCard as Card,
  AiManagerChangedError,
  AiManagerInvalidError,
  type AiManagerReview,
  REVIEW_RANGES,
} from "./aiManagerClient";
import { type AiTextKey, ait } from "./text";

type NumberKey = keyof typeof REVIEW_RANGES;
type Draft = Record<NumberKey, string> & { time: string };
type Errors = Partial<Record<NumberKey | "reason", string>>;

const NUMBERS: readonly NumberKey[] = [
  "urgent_repair_minutes",
  "repair_urgent_days",
  "repair_normal_days",
  "repeat_problem_count",
  "repeat_problem_days",
  "meter_late_days",
  "late_count_per_week",
  "expense_wait_days",
];

function draftOf(review: AiManagerReview): Draft {
  const draft = { time: review.day_review_time } as Draft;
  for (const key of NUMBERS) draft[key] = String(review[key]);
  return draft;
}

export function ReviewLinesSection({
  api,
  language,
  propertyId,
  card,
  onCard,
}: {
  api: AiManagerApi;
  language: Language;
  propertyId: string;
  card: Card;
  onCard: (next: Card) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(card.review));
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  // A newer card with other saved lines (saved here or by someone else) shows them; a save of
  // another part of the card keeps unsaved edits here. The check runs while rendering, not in an
  // effect: an effect ran after the first paint and could undo a number typed at once.
  const savedLines = JSON.stringify(card.review);
  const [shownLines, setShownLines] = useState(savedLines);
  if (shownLines !== savedLines) {
    setShownLines(savedLines);
    setDraft(draftOf(card.review));
  }

  function change(patch: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setSaved(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found: Errors = {};
    const values = {} as Record<NumberKey, number>;
    for (const key of NUMBERS) {
      const [low, high] = REVIEW_RANGES[key];
      const typed = draft[key].trim();
      const value = Number(typed);
      if (!/^\d{1,4}$/.test(typed) || value < low || value > high) {
        found[key] = ait(language, "rv_range", low, high);
      } else {
        values[key] = value;
      }
    }
    if (reason.trim() === "") found.reason = ait(language, "ai_need_reason");
    setErrors(found);
    setProblem(null);
    setSaved(false);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      const next = await api.saveReview(propertyId, card.version, {
        day_review_time: draft.time,
        ...values,
        reason: reason.trim(),
      });
      onCard(next);
      setReason("");
      setSaved(true);
    } catch (error) {
      if (error instanceof AiManagerChangedError) {
        setProblem(ait(language, "ai_changed"));
        try {
          onCard(await api.read(propertyId));
        } catch {
          setProblem(ait(language, "ai_failed"));
        }
      } else if (error instanceof AiManagerInvalidError) {
        setProblem(ait(language, "ai_invalid"));
      } else {
        setProblem(ait(language, "ai_failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="ai-review-title" className="ui-card">
      <header className="ui-chead">
        <h2 id="ai-review-title">{ait(language, "rv_title")}</h2>
        <p className="ui-small ui-muted">{ait(language, "rv_sub")}</p>
      </header>
      <form
        className="ui-formpage ui-form"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        <div className="ui-field">
          <label htmlFor="ai-review-time">{ait(language, "rv_time")}</label>
          <input
            aria-describedby="ai-review-time-help"
            id="ai-review-time"
            onChange={(event) => {
              change({ time: event.target.value });
            }}
            type="time"
            value={draft.time}
          />
          <p className="help" id="ai-review-time-help">
            {ait(language, "rv_time_help")}
          </p>
        </div>
        <fieldset className="ui-radios">
          <legend>{ait(language, "rv_numbers")}</legend>
          <div className="ui-row2">
            {NUMBERS.map((key) => {
              const id = `ai-review-${key}`;
              const error = errors[key];
              return (
                <div className="ui-field" key={key}>
                  <label htmlFor={id}>
                    {ait(language, `rv_${key}` as AiTextKey)}
                  </label>
                  <input
                    aria-describedby={
                      error === undefined ? undefined : `${id}-e`
                    }
                    aria-invalid={error !== undefined}
                    id={id}
                    inputMode="numeric"
                    onChange={(event) => {
                      change({ [key]: event.target.value });
                    }}
                    value={draft[key]}
                  />
                  <FieldError id={`${id}-e`} text={error ?? null} />
                </div>
              );
            })}
          </div>
          <p className="help">{ait(language, "rv_fixed")}</p>
        </fieldset>
        <div className="ui-field">
          <label htmlFor="ai-review-reason">
            {ait(language, "rv_reason")}
            <span className="req">{ait(language, "ai_required")}</span>
          </label>
          <input
            aria-describedby={
              errors.reason === undefined ? undefined : "ai-review-reason-e"
            }
            aria-invalid={errors.reason !== undefined}
            autoComplete="off"
            id="ai-review-reason"
            maxLength={500}
            onChange={(event) => {
              setReason(event.target.value);
            }}
            value={reason}
          />
          <FieldError id="ai-review-reason-e" text={errors.reason ?? null} />
        </div>
        {problem !== null && (
          <p className="ui-error" role="alert">
            {problem}
          </p>
        )}
        {saved && (
          <div className="ui-notice info" role="status">
            <Icon name="check" />
            <p>{ait(language, "rv_saved")}</p>
          </div>
        )}
        <div className="ui-actions">
          <button className="ui-btn" disabled={busy} type="submit">
            {ait(language, busy ? "ai_saving" : "rv_save")}
          </button>
        </div>
      </form>
    </section>
  );
}
