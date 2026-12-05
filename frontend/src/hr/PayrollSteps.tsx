// HR design (DL-355, DL-361): a payroll's four steps as one bar: List made, Sent for approval,
// Approved, Paid "x of y". A done step has its day and a tick, the step that waits is amber
// ("Waits for you" when the next step is this person's), a list sent back says so. The same bar
// is on the HR overview's Pay card and on the Payroll page's top card. Display only.

import { dayText } from "../shell/format";
import type { Language } from "../signInText";
import type { PayrollRun } from "./hrClient";
import { ht } from "./text";

type StepState = "done" | "now" | "back" | "later";

function shortDay(day: string | null | undefined): string {
  return day === null || day === undefined ? "" : dayText(day).slice(0, 5);
}

export function PayrollSteps({
  language,
  run,
  people,
  paid,
  yours,
  label,
}: {
  language: Language;
  run: PayrollRun;
  /** How many people the list pays, and how many of them are paid. */
  people: number;
  paid: number;
  /** The step that waits is this person's to take. */
  yours: boolean;
  label: string;
}) {
  const lastAt = (type: string) =>
    run.events
      .filter((event) => event.event_type === type)
      .map((event) => event.at)
      .pop() ?? null;
  const sent = run.state === "SENT_FOR_APPROVAL" || run.state === "APPROVED";
  const approved = run.state === "APPROVED";
  const allPaid = people > 0 && paid >= people;
  const waiting = ht(language, yours ? "ov_s_yours" : "ov_s_waits");
  const doneNote = (at: string | null) =>
    ht(language, "ov_s_done", shortDay(at?.slice(0, 10)));
  const steps: { label: string; state: StepState; note: string }[] = [
    {
      label: ht(language, "ov_s_made"),
      state: "done",
      note: doneNote(lastAt("LIST_MADE")),
    },
    {
      label: ht(language, "ov_s_sent"),
      state: sent ? "done" : run.state === "SENT_BACK" ? "back" : "now",
      note: sent
        ? doneNote(lastAt("SENT_FOR_APPROVAL"))
        : run.state === "SENT_BACK"
          ? ht(language, "ov_s_sent_back")
          : waiting,
    },
    {
      label: ht(language, "ov_s_approved"),
      state: approved ? "done" : sent ? "now" : "later",
      note: approved ? doneNote(lastAt("APPROVED")) : sent ? waiting : "",
    },
    {
      label: ht(language, "ov_s_paid"),
      state: allPaid ? "done" : approved ? "now" : "later",
      note: ht(language, "ov_paid_of", paid, people),
    },
  ];
  return (
    <ol aria-label={label} className="hr-steps">
      {steps.map((step) => (
        <li
          aria-current={step.state === "now" ? "step" : undefined}
          className={step.state}
          key={step.label}
        >
          <b>{step.label}</b>
          {step.note !== "" && <span>{step.note}</span>}
        </li>
      ))}
    </ol>
  );
}
