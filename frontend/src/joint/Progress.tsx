// DL-340: how far a Joint Inspection is, "8 of 13 lines marked", on the Inspections list and on
// the form.

import type { Language } from "../signInText";
import { jt } from "./text";

export function Progress({
  language,
  marked,
  lines,
}: {
  language: Language;
  marked: number;
  lines: number;
}) {
  const label = jt(language, "progress_of", marked, lines);
  const percent = lines === 0 ? 0 : Math.round((marked / lines) * 100);
  return (
    <div className="ji-progress">
      <div
        aria-label={label}
        aria-valuemax={lines}
        aria-valuemin={0}
        aria-valuenow={marked}
        className="ui-progress"
        role="progressbar"
      >
        <span style={{ width: `${String(percent)}%` }} />
      </div>
      <span aria-hidden="true" className="ui-small ui-num">
        {label}
      </span>
    </div>
  );
}
