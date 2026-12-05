// AI Manager upgrade step 6 (DL-291, mock-up phase 4 "Settings · AI Manager"): the "Day review
// and needs attention" lines on the Owner's AI Manager card: the 18:00 day review time, the
// urgent repair warning time and the "needs attention" numbers, each one changeable within the
// ranges of migration 473. A change needs a reason and is saved with the version read (412 if
// someone saved first). The staff checklist time, the suggestions per review and the questions
// per employee stay as agreed (fixed in the reviews, step 2). AI staff design PR 6 (DL-370): a
// short section like the others, with its own Save bar; the reason box shows after a change.

import {
  SettingsSection,
  UnitField,
  useSections,
} from "../aistaff/SettingsParts";
import type { Language } from "../signInText";
import { managerFailure } from "./saveFailure";
import {
  type AiManagerApi,
  type AiManagerCard as Card,
  REVIEW_RANGES,
} from "./aiManagerClient";
import { type AiTextKey, ait } from "./text";

type NumberKey = keyof typeof REVIEW_RANGES;
type Field = NumberKey | "time";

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

function fieldsOf(card: Card): Record<Field, string> {
  const fields = { time: card.review.day_review_time } as Record<Field, string>;
  for (const key of NUMBERS) fields[key] = String(card.review[key]);
  return fields;
}

const SECTIONS: Record<"review", readonly Field[]> = {
  review: ["time", ...NUMBERS],
};

/** The number typed, when it is a whole number within the key's range; else null. */
function inRange(key: NumberKey, text: string): number | null {
  const [low, high] = REVIEW_RANGES[key];
  const typed = text.trim();
  const value = Number(typed);
  return /^\d{1,4}$/.test(typed) && value >= low && value <= high
    ? value
    : null;
}

export function ReviewLinesSection({
  api,
  language,
  propertyId,
  card,
  onCard,
  onLost,
}: {
  api: AiManagerApi;
  language: Language;
  propertyId: string;
  card: Card;
  onCard: (next: Card) => void;
  onLost: () => void;
}) {
  const form = useSections(card, onCard, {
    fieldsOf,
    sections: SECTIONS,
    check: (_section, fields) => {
      const found: Partial<Record<Field, string>> = {};
      for (const key of NUMBERS) {
        if (inRange(key, fields[key]) === null) {
          const [low, high] = REVIEW_RANGES[key];
          found[key] = ait(language, "rv_range", low, high);
        }
      }
      return found;
    },
    // Checked above: every number is within its range.
    save: (fields, reason) => {
      const values = {} as Record<NumberKey, number>;
      for (const key of NUMBERS) values[key] = inRange(key, fields[key]) ?? 0;
      return api.saveReview(propertyId, card.version, {
        day_review_time: fields.time,
        ...values,
        reason,
      });
    },
    reread: () => api.read(propertyId),
    failure: (error) => managerFailure(language, error),
    lost: onLost,
  });

  return (
    <SettingsSection
      form={form}
      id="ai-review"
      language={language}
      savedText={ait(language, "rv_saved")}
      section="review"
      title={ait(language, "rv_title")}
    >
      <p className="ais-sec-note">{ait(language, "rv_sub")}</p>
      <UnitField
        form={form}
        help={ait(language, "rv_time_help")}
        id="ai-review-time"
        label={ait(language, "rv_time")}
        language={language}
        name="time"
        section="review"
        time
      />
      <fieldset className="ui-radios">
        <legend>{ait(language, "rv_numbers")}</legend>
        <div className="ui-row2">
          {NUMBERS.map((key) => (
            <UnitField
              form={form}
              id={`ai-review-${key}`}
              key={key}
              label={ait(language, `rv_${key}` as AiTextKey)}
              language={language}
              name={key}
              section="review"
            />
          ))}
        </div>
        <p className="help">{ait(language, "rv_fixed")}</p>
      </fieldset>
    </SettingsSection>
  );
}
