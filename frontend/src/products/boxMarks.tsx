// UX-46 (task T87): in the Products dialogs a wrong amount, percent, quantity or reorder number is
// marked at its own box, with its message under it. The shared rules then put the cursor on the
// first wrong box (focusRefused.ts) and fill the summary of a long form (errorSummary.tsx).

import { useState } from "react";

import { Icon } from "../shell/icons";
import type { Language } from "../signInText";
import { quantityFromText, WHOLE_UNITS } from "./productsClient";
import { pt } from "./text";

/** What is wrong with a box now; null when it is right. A box that cannot be judged gives a
 * function: it gets the message shown now and says what stays of it. */
type Fault = string | null | ((shown: string) => string | null);

/** What is wrong with an amount of money that must be above 0. */
export function moneyFault(
  language: Language,
  cents: number | null,
): string | null {
  return cents === null || cents <= 0 ? pt(language, "e_money") : null;
}

/** What is wrong with a typed quantity. `there` is what the place holds, null for no limit. */
export function quantityFault(
  language: Language,
  typed: string,
  unit: string,
  there: string | number | null,
): string | null {
  const amount = quantityFromText(typed, unit);
  if (amount === null) {
    const kind = WHOLE_UNITS.has(unit) ? "e_qty_whole" : "e_qty_part";
    return pt(language, "e_qty", pt(language, kind));
  }
  return there !== null && Number(amount) > Number(there)
    ? pt(language, "e_short", there)
    : null;
}

/**
 * The marks of one dialog's boxes and the message at its foot. `faults` names each box by its id.
 * Only a refused press sets a mark. A mark goes as soon as its box is right, and while it stays
 * its message says what is wrong now.
 */
export function useBoxMarks<Id extends string>(
  failure: string | null,
  faults: Record<Id, Fault>,
) {
  const [marks, setMarks] = useState<ReadonlyMap<string, string>>(new Map());
  const [error, setFormError] = useState<string | null>(null);
  // A refused press hides the server's older message until the next send, which clears it.
  const [hidden, setHidden] = useState(false);
  if (hidden && failure === null) setHidden(false);

  const now = new Map<string, string>();
  for (const [id, fault] of Object.entries<Fault>(faults)) {
    const shown = marks.get(id);
    if (shown === undefined) continue;
    const text = typeof fault === "function" ? fault(shown) : fault;
    if (text !== null) now.set(id, text);
  }
  if ([...marks].some(([id, shown]) => now.get(id) !== shown)) setMarks(now);

  return {
    /** The message at the foot of the form. */
    foot: error ?? (hidden ? null : failure),
    /** Refuses a press with a message at the foot, or takes that message away (null). */
    setError: (text: string | null) => {
      setFormError(text);
      if (text === null) return;
      setMarks(new Map());
      setHidden(failure !== null);
    },
    /** Refuses a press for its wrong boxes: marks each of them and empties the foot. */
    refuse: () => {
      const wrong = new Map<string, string>();
      for (const [id, fault] of Object.entries<Fault>(faults))
        if (typeof fault === "string") wrong.set(id, fault);
      setMarks(wrong);
      setFormError(null);
      setHidden(failure !== null);
    },
    /** The id, the mark and the description of a box: its message first, then its help text. */
    box: (id: Id, help?: string) => {
      const wrong = now.has(id);
      return {
        id,
        "aria-invalid": wrong || undefined,
        "aria-describedby": wrong ? [`${id}-e`, help].join(" ").trim() : help,
      };
    },
    /** The message under a marked box. The cursor goes to the box, so it is not an alert. */
    message: (id: Id) => {
      const text = now.get(id);
      if (text === undefined) return null;
      return (
        <p className="ui-error" id={`${id}-e`}>
          <Icon name="alert" small />
          <span>{text}</span>
        </p>
      );
    },
  };
}
