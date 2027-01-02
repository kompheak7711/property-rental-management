// T141 (DL-448): the box for the day of the reading, on the typing list and in Import. What is
// typed stays in the box; the page checks it with readingDayProblem before it sends a reading.

import { DateInput } from "../shell/DateInput";
import { dayText } from "../shell/format";
import { Icon } from "../shell/icons";
import type { Language } from "../signInText";
import { utt } from "./text";
import type { ReadingDayProblem } from "./utilitiesData";

export function ReadingDay({
  language,
  id,
  day,
  first,
  today,
  problem,
  onChange,
}: {
  language: Language;
  id: string;
  /** yyyy-mm-dd, or what is typed so far. */
  day: string;
  /** The first day that can be chosen; the last one is today. */
  first: string;
  today: string;
  /** Why the day was refused, until another day is typed. */
  problem: ReadingDayProblem | null;
  onChange: (day: string) => void;
}) {
  const help = `${id}-help`;
  const error = `${id}-err`;
  return (
    <div className="ui-field">
      {/* The box keeps its own width; the long words under it do not stretch it. ui-pageform gives
          it the look of the other boxes, also where no dialog is around it. */}
      <div className="ui-qa ui-pageform">
        <div className="ui-field">
          <label htmlFor={id}>{utt(language, "day_label")}</label>
          <DateInput
            calendarLabel={utt(language, "day_label")}
            describedBy={problem === null ? help : `${help} ${error}`}
            id={id}
            invalid={problem !== null}
            language={language}
            max={today}
            min={first}
            onChange={onChange}
            value={day}
          />
        </div>
      </div>
      <p className="help" id={help}>
        {utt(language, "day_help", dayText(first))}
      </p>
      {problem !== null && (
        <p className="ui-error" id={error} role="alert">
          <Icon name="alert" small />
          <span>{utt(language, problem, dayText(first))}</span>
        </p>
      )}
    </div>
  );
}
