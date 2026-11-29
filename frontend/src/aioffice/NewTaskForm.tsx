// AI Manager upgrade step 6 (DL-291, flow 5 "give a task yourself"): New task on the AI office
// page, for the Owner and the Manager (right "Give tasks"). The employee list is the employees
// linked to the Staff bot who work on the due day (the server's choices for that day); the title
// and details go to the Staff bot exactly as written. One request id per form, so a second tap
// or a retry after a lost answer gives one task, not two.

import { type FormEvent, useCallback, useEffect, useState } from "react";

import { FieldError } from "../settings/BusinessTab";
import type { Language } from "../signInText";
import {
  type AiOfficeApi,
  AiOfficeForbiddenError,
  AiOfficeInvalidError,
  type TaskChoices,
  addDays,
} from "./aiOfficeClient";
import { aot, hasAoText } from "./text";

const TITLE_MAX = 100;
const DETAILS_MAX = 1000;

type Errors = Partial<Record<"due" | "employee" | "title" | "details", string>>;

export function NewTaskForm({
  api,
  language,
  propertyId,
  today,
  onGiven,
  onCancel,
}: {
  api: AiOfficeApi;
  language: Language;
  propertyId: string;
  /** Today at the Property ("2026-11-29"), from the page's answer. */
  today: string;
  onGiven: (number: string, employee: string) => void;
  onCancel: () => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [due, setDue] = useState(() => addDays(today, 1));
  const [choices, setChoices] = useState<TaskChoices | null>(null);
  const [choicesFailed, setChoicesFailed] = useState(false);
  const [employee, setEmployee] = useState("");
  const [about, setAbout] = useState("");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const last = addDays(today, 7);
  const dayOk = due >= today && due <= last;

  const load = useCallback(
    async (day: string) => {
      setChoicesFailed(false);
      try {
        const found = await api.choices(propertyId, day);
        setChoices(found);
        // Someone not free on the new day is taken off the form.
        setEmployee((current) =>
          found.people.some((person) => person.employee_id === current)
            ? current
            : "",
        );
      } catch {
        setChoices(null);
        setChoicesFailed(true);
      }
    },
    [api, propertyId],
  );

  useEffect(() => {
    if (dayOk) void load(due);
  }, [due, dayOk, load]);

  const people = choices?.people ?? [];
  const units = choices?.units ?? [];
  const reports = choices?.problem_reports ?? [];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = title.trim();
    const written = details.trim();
    // Every wrong field is marked at once, next to the field (screen checklist rule 13i).
    const found: Errors = {};
    if (!dayOk) found.due = aot(language, "nt_bad_day");
    if (employee === "") found.employee = aot(language, "nt_need_employee");
    if (typed === "") found.title = aot(language, "nt_need_title");
    else if (typed.length > TITLE_MAX)
      found.title = aot(language, "nt_long_title");
    if (written.length > DETAILS_MAX)
      found.details = aot(language, "nt_long_details");
    setErrors(found);
    setProblem(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      const given = await api.give(propertyId, {
        request_id: requestId,
        employee_id: employee,
        due_on: due,
        unit_id: about.startsWith("u:") ? about.slice(2) : null,
        problem_report_id: about.startsWith("p:") ? about.slice(2) : null,
        title: typed,
        details: written === "" ? null : written,
      });
      const name =
        people.find((person) => person.employee_id === employee)?.name ?? "";
      onGiven(given.number, name);
    } catch (error) {
      if (error instanceof AiOfficeInvalidError) {
        const key = `nt_e_${error.code}`;
        const words = aot(language, hasAoText(key) ? key : "nt_e_other");
        if (error.code === "AI_OFFICE_NOT_FREE") {
          setErrors({ employee: words });
          void load(due);
        } else if (error.code === "AI_OFFICE_OUT_OF_RANGE") {
          setErrors({ due: words });
        } else {
          setProblem(words);
        }
      } else if (error instanceof AiOfficeForbiddenError) {
        setProblem(aot(language, "ao_forbidden"));
      } else {
        setProblem(aot(language, "nt_failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="ao-new-title" className="ao-newtask">
      <header className="ui-chead">
        <h3 id="ao-new-title">{aot(language, "nt_title")}</h3>
        <p className="ui-small ui-muted">{aot(language, "nt_sub")}</p>
      </header>
      <form
        className="ui-formpage ui-form"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        <div className="ui-row2">
          <div className="ui-field">
            <label htmlFor="ao-new-due">{aot(language, "nt_due")}</label>
            <input
              aria-describedby={
                errors.due === undefined
                  ? "ao-new-due-help"
                  : "ao-new-due-help ao-new-due-e"
              }
              aria-invalid={errors.due !== undefined}
              id="ao-new-due"
              max={last}
              min={today}
              onChange={(event) => {
                setDue(event.target.value);
              }}
              type="date"
              value={due}
            />
            <p className="help" id="ao-new-due-help">
              {aot(language, "nt_due_help")}
            </p>
            <FieldError id="ao-new-due-e" text={errors.due ?? null} />
          </div>
          <div className="ui-field">
            <label htmlFor="ao-new-employee">
              {aot(language, "nt_employee")}
              <span className="req">{aot(language, "nt_required")}</span>
            </label>
            <select
              aria-describedby={
                errors.employee === undefined
                  ? "ao-new-employee-help"
                  : "ao-new-employee-help ao-new-employee-e"
              }
              aria-invalid={errors.employee !== undefined}
              id="ao-new-employee"
              onChange={(event) => {
                setEmployee(event.target.value);
              }}
              value={employee}
            >
              <option value="">{aot(language, "nt_pick")}</option>
              {people.map((person) => {
                const job = language === "km" ? person.job_km : person.job;
                return (
                  <option key={person.employee_id} value={person.employee_id}>
                    {job === null || job === ""
                      ? person.name
                      : `${person.name} (${job})`}
                  </option>
                );
              })}
            </select>
            <p className="help" id="ao-new-employee-help">
              {aot(
                language,
                choices !== null && people.length === 0
                  ? "nt_no_people"
                  : "nt_employee_help",
              )}
            </p>
            {choicesFailed && (
              <p className="ui-error" role="alert">
                {aot(language, "nt_choices_failed")}{" "}
                <button
                  className="ui-btn link"
                  onClick={() => void load(due)}
                  type="button"
                >
                  {aot(language, "ao_retry")}
                </button>
              </p>
            )}
            <FieldError id="ao-new-employee-e" text={errors.employee ?? null} />
          </div>
        </div>
        <div className="ui-field">
          <label htmlFor="ao-new-about">{aot(language, "nt_about")}</label>
          <select
            id="ao-new-about"
            onChange={(event) => {
              setAbout(event.target.value);
            }}
            value={about}
          >
            <option value="">{aot(language, "nt_nothing")}</option>
            {reports.length > 0 && (
              <optgroup label={aot(language, "nt_reports")}>
                {reports.map((report) => {
                  const kind =
                    (language === "km" ? report.type_km : report.type_en) ??
                    report.type_en ??
                    "";
                  const where =
                    report.unit === null
                      ? kind
                      : `${aot(language, "nt_unit", report.unit)}${kind === "" ? "" : `, ${kind}`}`;
                  return (
                    <option
                      key={report.problem_report_id}
                      value={`p:${report.problem_report_id}`}
                    >
                      {aot(language, "nt_report", report.number, where)}
                      {report.urgent ? ` (${aot(language, "nt_urgent")})` : ""}
                    </option>
                  );
                })}
              </optgroup>
            )}
            {units.length > 0 && (
              <optgroup label={aot(language, "nt_units")}>
                {units.map((unit) => (
                  <option key={unit.unit_id} value={`u:${unit.unit_id}`}>
                    {aot(language, "nt_unit", unit.number)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
        <div className="ui-field">
          <label htmlFor="ao-new-title-input">
            {aot(language, "nt_task_title")}
            <span className="req">{aot(language, "nt_required")}</span>
          </label>
          <input
            aria-describedby={
              errors.title === undefined ? undefined : "ao-new-title-e"
            }
            aria-invalid={errors.title !== undefined}
            autoComplete="off"
            id="ao-new-title-input"
            maxLength={TITLE_MAX}
            onChange={(event) => {
              setTitle(event.target.value);
            }}
            value={title}
          />
          <FieldError id="ao-new-title-e" text={errors.title ?? null} />
        </div>
        <div className="ui-field">
          <label htmlFor="ao-new-details">{aot(language, "nt_details")}</label>
          <textarea
            aria-describedby={
              errors.details === undefined
                ? "ao-new-details-help"
                : "ao-new-details-help ao-new-details-e"
            }
            aria-invalid={errors.details !== undefined}
            id="ao-new-details"
            maxLength={DETAILS_MAX}
            onChange={(event) => {
              setDetails(event.target.value);
            }}
            rows={3}
            value={details}
          />
          <p className="help" id="ao-new-details-help">
            {aot(language, "nt_details_help")}
          </p>
          <FieldError id="ao-new-details-e" text={errors.details ?? null} />
        </div>
        {problem !== null && (
          <p className="ui-error" role="alert">
            {problem}
          </p>
        )}
        <div className="ui-actions">
          <button className="ui-btn primary" disabled={busy} type="submit">
            {aot(language, busy ? "nt_giving" : "nt_give")}
          </button>
          <button className="ui-btn" onClick={onCancel} type="button">
            {aot(language, "nt_cancel")}
          </button>
        </div>
      </form>
    </section>
  );
}
