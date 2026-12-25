// HRIS phase 6: the boxes and small helpers the Employees screens share (job, pay, contract,
// emergency contact, nationality, choices). Split out of EmployeesPage.tsx (HR design 4).

import { useMemo, useState } from "react";

import { DateInput, isDay } from "../shell/DateInput";
import { dayText } from "../shell/format";
import { Chip, Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import {
  amountProblem,
  Failure,
  Field,
  type Marks,
  nameOf,
  ReasonField,
  shiftText,
  useHrBusy,
} from "./common";
import {
  type Body,
  type ContractType,
  type Employee,
  type HrChoices,
  type PayMethod,
  RELATIONS,
  type Relation,
  type ReportRole,
  type CaretakerShift,
  type Sex,
  type ShiftCode,
} from "./hrClient";
import { countryChoices } from "./countries";
import { codeText, ht, type HrTextKey } from "./text";

const SHIFTS: readonly CaretakerShift[] = ["MORNING", "AFTERNOON", "NIGHT"];
export const ROLES: readonly ReportRole[] = [
  "CLEANER",
  "TECHNICIAN",
  "CARETAKER",
  "METER_READER",
  "AUTHORIZER",
];
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const DOC_KINDS = [
  "CONTRACT",
  "ID_CARD",
  "CERTIFICATE",
  "OTHER",
] as const;
export const ID_TYPES = ["NATIONAL_ID", "PASSPORT"] as const;
/** A JSON body carries the photo as base64; the server takes at most 20 MB in all. */
export const ID_PHOTO_MAX_BYTES = 15 * 1024 * 1024;
export const ID_PHOTO_TYPES = ["image/jpeg", "image/png", "application/pdf"];

function usesShifts(jobs: HrChoices["job_titles"], job: string): boolean {
  return jobs.find((one) => one.id === job)?.uses_shifts === true;
}

/** Days off a month on request (owner 06/11/2026: caretaker and cleaner 2), else null. */
function monthlyDaysOff(
  jobs: HrChoices["job_titles"],
  job: string,
): number | null {
  return jobs.find((one) => one.id === job)?.days_off_per_month ?? null;
}

/** Only the caretaker sends a shift; only a job with a weekly day off sends that day. */
export function jobBody(
  jobs: HrChoices["job_titles"],
  job: string,
  shift: CaretakerShift,
  dayOff: number,
): Body {
  return {
    job_title_id: job,
    ...(usesShifts(jobs, job) ? { shift_code: shift } : {}),
    ...(monthlyDaysOff(jobs, job) === null ? { usual_day_off: dayOff } : {}),
  };
}

export function caretakerShift(code: ShiftCode | null): CaretakerShift {
  return code === null || code === "OFFICE" ? "MORNING" : code;
}

export function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === "string" ? reader.result : "";
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => {
      reject(new Error("The file could not be read"));
    };
    reader.readAsDataURL(file);
  });
}

export function weekdayName(language: Language, day: number | null): string {
  return day === null ? "" : codeText(language, "wd_", String(day));
}

export function stateChip(language: Language, employee: Employee) {
  if (employee.state === "LEFT")
    return <Chip tone="neutral">{ht(language, "e_left")}</Chip>;
  if (employee.state === "LEAVING" && employee.left_on !== null)
    return (
      <Chip tone="warn">
        {ht(language, "e_leaves", dayText(employee.left_on))}
      </Chip>
    );
  if (employee.state === "STARTS_LATER")
    return (
      <Chip tone="info">
        {ht(language, "e_starts", dayText(employee.hired_on))}
      </Chip>
    );
  return <Chip tone="ok">{ht(language, "e_active")}</Chip>;
}

// HR design PR 2 (DL-356, owner 04/12/2026): the boxes of the six new employee items, shared by
// Add employee, Change details, Add contract and Set end date.

export const SEXES: readonly Sex[] = ["MALE", "FEMALE"];
const CONTRACT_TYPES: readonly ContractType[] = ["UDC", "FDC"];

/** The ISO day n months after the day (the last day of a shorter month). */
export function monthsAfter(day: string, months: number): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const date = Number(day.slice(8, 10));
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  first.setUTCDate(Math.min(date, last));
  return first.toISOString().slice(0, 10);
}

/** Option buttons in one row, with the box's own red message (DL-317). */
export function Choice<T extends string>({
  id,
  legend,
  note,
  options,
  label,
  value,
  onChange,
  error,
}: {
  id: string;
  legend: string;
  note: string;
  options: readonly T[];
  label: (code: T) => string;
  value: T | "";
  onChange: (code: T) => void;
  error: string | null;
}) {
  return (
    <div className="ui-field">
      <fieldset
        {...(error === null
          ? {}
          : { "aria-invalid": true, "aria-describedby": `${id}-e` })}
        className="ui-radios ui-radios-row"
        id={id}
        role="radiogroup"
      >
        <legend>
          {legend}
          <span className="req">{note}</span>
        </legend>
        {options.map((code) => (
          <label className="ui-chk" key={code}>
            <input
              checked={value === code}
              name={id}
              onChange={() => {
                onChange(code);
              }}
              type="radio"
              value={code}
            />
            {label(code)}
          </label>
        ))}
      </fieldset>
      {error !== null && (
        <p className="ui-error" id={`${id}-e`}>
          {error}
        </p>
      )}
    </div>
  );
}

export function NationalityField({
  id,
  language,
  value,
  onChange,
  required = false,
}: {
  id: string;
  language: Language;
  value: string;
  onChange: (code: string) => void;
  required?: boolean;
}) {
  const countries = useMemo(() => countryChoices(language), [language]);
  return (
    <Field
      id={id}
      label={ht(language, "e_nationality")}
      note={ht(language, required ? "required" : "optional")}
    >
      <select
        id={id}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        value={value}
      >
        {value === "" && <option value="">{ht(language, "e_choose")}</option>}
        {countries.map((one) => (
          <option key={one.code} value={one.code}>
            {one.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

export type ContactBox = "ecn" | "ecr" | "ecp";

export interface ContactDraft {
  name: string;
  relation: Relation | "";
  phone: string;
}

export const NO_CONTACT: ContactDraft = { name: "", relation: "", phone: "" };

export function contactProblems(
  contact: ContactDraft,
): Partial<Record<ContactBox, HrTextKey>> {
  const found: Partial<Record<ContactBox, HrTextKey>> = {};
  if (contact.name.trim() === "") found.ecn = "ae_miss_ec_name";
  if (contact.relation === "") found.ecr = "ae_miss_ec_relation";
  if (contact.phone.trim().length < 6) found.ecp = "ae_miss_ec_phone";
  return found;
}

export function contactBody(contact: ContactDraft): Body {
  return {
    name: contact.name.trim(),
    relation: contact.relation,
    phone: contact.phone.trim(),
  };
}

export function ContactFields({
  language,
  prefix,
  value,
  onChange,
  wrong,
  required = false,
}: {
  language: Language;
  prefix: string;
  value: ContactDraft;
  onChange: (value: ContactDraft) => void;
  wrong: Partial<Record<string, HrTextKey>>;
  required?: boolean;
}) {
  const note = ht(language, required ? "required" : "optional");
  const error = (box: ContactBox) => {
    const key = wrong[box];
    return key === undefined ? null : ht(language, key);
  };
  const marked = (box: ContactBox, id: string) =>
    wrong[box] === undefined
      ? {}
      : { "aria-invalid": true, "aria-describedby": `${id}-e` };
  return (
    <>
      <Field
        error={error("ecn")}
        id={`${prefix}-ecn`}
        label={ht(language, "e_ec_name")}
        note={note}
      >
        <input
          {...marked("ecn", `${prefix}-ecn`)}
          id={`${prefix}-ecn`}
          maxLength={120}
          onChange={(event) => {
            onChange({ ...value, name: event.target.value });
          }}
          value={value.name}
        />
      </Field>
      <Field
        error={error("ecr")}
        id={`${prefix}-ecr`}
        label={ht(language, "e_ec_relation")}
        note={note}
      >
        <select
          {...marked("ecr", `${prefix}-ecr`)}
          id={`${prefix}-ecr`}
          onChange={(event) => {
            onChange({ ...value, relation: event.target.value as Relation });
          }}
          value={value.relation}
        >
          <option value="">{ht(language, "e_choose")}</option>
          {RELATIONS.map((code) => (
            <option key={code} value={code}>
              {codeText(language, "rel_", code)}
            </option>
          ))}
        </select>
      </Field>
      <Field
        error={error("ecp")}
        id={`${prefix}-ecp`}
        label={ht(language, "e_ec_phone")}
        note={note}
      >
        <input
          {...marked("ecp", `${prefix}-ecp`)}
          id={`${prefix}-ecp`}
          inputMode="tel"
          maxLength={30}
          onChange={(event) => {
            onChange({ ...value, phone: event.target.value });
          }}
          value={value.phone}
        />
      </Field>
    </>
  );
}

export type ContractBox = "ct" | "cte" | "prob";

export interface ContractDraft {
  type: ContractType | "";
  end: string;
  probation: string;
}

export const NO_CONTRACT: ContractDraft = { type: "", end: "", probation: "" };

/**
 * The contract rules the server checks too: FDC ends after its start; probation within 3 months.
 * Only real days are compared. While the other date is not a real day (half typed), a mark in
 * `shown` that came from comparing the two stays; without `shown` the box is not marked for it.
 */
export function contractProblems(
  { type, end, probation }: ContractDraft,
  start: string,
  shown: Partial<Record<ContractBox, HrTextKey>> = {},
): Partial<Record<ContractBox, HrTextKey>> {
  const found: Partial<Record<ContractBox, HrTextKey>> = {};
  if (type === "") found.ct = "ae_miss_contract";
  if (type === "FDC") {
    if (!isDay(end)) found.cte = "ae_miss_contract_end";
    else if (
      isDay(start) ? end <= start : shown.cte === "ae_contract_end_after"
    )
      found.cte = "ae_contract_end_after";
  }
  if (probation === "") return found;
  if (!isDay(probation)) found.prob = "day_bad";
  else if (
    isDay(start)
      ? probation <= start || probation > monthsAfter(start, 3)
      : shown.prob === "ae_probation_bad"
  )
    found.prob = "ae_probation_bad";
  else if (
    type === "FDC" &&
    (isDay(end) ? probation > end : shown.prob === "ae_probation_after_end")
  )
    found.prob = "ae_probation_after_end";
  return found;
}

export function contractBody(contract: ContractDraft): Body {
  return {
    contract_type: contract.type,
    ...(contract.type === "FDC" && contract.end !== ""
      ? { ends_on: contract.end }
      : {}),
    ...(contract.probation === ""
      ? {}
      : { probation_ends_on: contract.probation }),
  };
}

export function ContractFields({
  language,
  prefix,
  value,
  onChange,
  wrong,
}: {
  language: Language;
  prefix: string;
  value: ContractDraft;
  onChange: (value: ContractDraft) => void;
  wrong: Partial<Record<string, HrTextKey>>;
}) {
  const error = (box: ContractBox) => {
    const key = wrong[box];
    return key === undefined ? null : ht(language, key);
  };
  return (
    <>
      <Choice
        error={error("ct")}
        id={`${prefix}-ct`}
        label={(code) => codeText(language, "ct_", code)}
        legend={ht(language, "e_contract_type")}
        note={ht(language, "required")}
        onChange={(type) => {
          onChange({ ...value, type });
        }}
        options={CONTRACT_TYPES}
        value={value.type}
      />
      {value.type === "FDC" && (
        <Field
          error={error("cte")}
          id={`${prefix}-cte`}
          label={ht(language, "e_contract_end")}
          note={ht(language, "required")}
        >
          <DateInput
            describedBy={
              wrong.cte === undefined ? undefined : `${prefix}-cte-e`
            }
            id={`${prefix}-cte`}
            invalid={wrong.cte !== undefined}
            language={language}
            onChange={(end) => {
              onChange({ ...value, end });
            }}
            value={value.end}
          />
        </Field>
      )}
      <Field
        error={error("prob")}
        help={ht(language, "e_probation_note")}
        id={`${prefix}-prob`}
        label={ht(language, "e_probation")}
        note={ht(language, "optional")}
      >
        <DateInput
          describedBy={
            wrong.prob === undefined ? `${prefix}-prob-h` : `${prefix}-prob-e`
          }
          id={`${prefix}-prob`}
          invalid={wrong.prob !== undefined}
          language={language}
          onChange={(probation) => {
            onChange({ ...value, probation });
          }}
          value={value.probation}
        />
      </Field>
    </>
  );
}

export function JobFields({
  language,
  prefix,
  jobs,
  job,
  setJob,
  shift,
  setShift,
  dayOff,
  setDayOff,
}: {
  language: Language;
  prefix: string;
  jobs: HrChoices["job_titles"];
  job: string;
  setJob: (value: string) => void;
  shift: CaretakerShift;
  setShift: (value: CaretakerShift) => void;
  dayOff: number;
  setDayOff: (value: number) => void;
}) {
  const shifts = usesShifts(jobs, job);
  const monthly = monthlyDaysOff(jobs, job);
  return (
    <>
      <Field
        id={`${prefix}-job`}
        label={ht(language, "e_job")}
        note={ht(language, "required")}
      >
        <select
          id={`${prefix}-job`}
          onChange={(event) => {
            setJob(event.target.value);
          }}
          value={job}
        >
          {jobs.map((one) => (
            <option key={one.id} value={one.id}>
              {nameOf(language, one)}
            </option>
          ))}
        </select>
      </Field>
      {shifts ? (
        <Field
          help={ht(language, "e_night_note")}
          id={`${prefix}-shift`}
          label={ht(language, "e_shift")}
          note={ht(language, "required")}
        >
          <select
            id={`${prefix}-shift`}
            onChange={(event) => {
              setShift(event.target.value as CaretakerShift);
            }}
            value={shift}
          >
            {SHIFTS.map((code) => (
              <option key={code} value={code}>
                {shiftText(language, code)}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        <p className="ui-muted ui-small">{ht(language, "e_office_hours")}</p>
      )}
      {monthly !== null ? (
        <p className="ui-muted ui-small">
          {ht(language, "e_monthly_off", monthly)}
        </p>
      ) : (
        <>
          <Field
            id={`${prefix}-off`}
            label={ht(language, "e_dayoff")}
            note={ht(language, "required")}
          >
            <select
              id={`${prefix}-off`}
              onChange={(event) => {
                setDayOff(Number(event.target.value));
              }}
              value={dayOff}
            >
              {WEEKDAYS.map((day) => (
                <option key={day} value={day}>
                  {weekdayName(language, day)}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}
    </>
  );
}

export type PayBox = "sal" | "abn" | "abc";

/** The server's rule for an ABA account number: digits and spaces, 6 to 30 together
 * (app.hr_add_pay_terms in 20270430_300_hr_employees.py). */
const ABA_NUMBER = /^[0-9 ]{6,30}$/;

/** The pay rules the server checks too. Only ABA needs an account. */
export function payProblems(
  salary: string,
  method: PayMethod,
  abaName: string,
  abaNumber: string,
): Marks<PayBox> {
  const found: Marks<PayBox> = {};
  const amount = amountProblem(salary);
  if (amount !== null) found.sal = amount;
  if (method !== "ABA") return found;
  if (abaName.trim() === "") found.abn = "e_aba_name_bad";
  if (!ABA_NUMBER.test(abaNumber.trim())) found.abc = "e_aba_number_bad";
  return found;
}

export function PayFields({
  language,
  prefix,
  salary,
  setSalary,
  wrong,
  method,
  setMethod,
  abaName,
  setAbaName,
  abaNumber,
  setAbaNumber,
}: {
  language: Language;
  prefix: string;
  salary: string;
  setSalary: (value: string) => void;
  /** The boxes that are marked wrong, each with its message (UX-46). */
  wrong: Marks<PayBox>;
  method: PayMethod;
  setMethod: (value: PayMethod) => void;
  abaName: string;
  setAbaName: (value: string) => void;
  abaNumber: string;
  setAbaNumber: (value: string) => void;
}) {
  const error = (box: PayBox) => {
    const key = wrong[box];
    return key === undefined ? null : ht(language, key);
  };
  const marked = (box: PayBox) =>
    wrong[box] === undefined
      ? {}
      : { "aria-invalid": true, "aria-describedby": `${prefix}-${box}-e` };
  return (
    <>
      <Field
        error={error("sal")}
        id={`${prefix}-sal`}
        label={ht(language, "e_salary")}
      >
        <div className="ui-money">
          <span aria-hidden="true">$</span>
          <input
            {...marked("sal")}
            autoComplete="off"
            id={`${prefix}-sal`}
            inputMode="decimal"
            onChange={(event) => {
              setSalary(event.target.value);
            }}
            value={salary}
          />
        </div>
      </Field>
      <Field id={`${prefix}-met`} label={ht(language, "e_method")}>
        <select
          id={`${prefix}-met`}
          onChange={(event) => {
            setMethod(event.target.value as PayMethod);
          }}
          value={method}
        >
          {(["CASH_USD", "ABA"] as const).map((code) => (
            <option key={code} value={code}>
              {codeText(language, "pm_", code)}
            </option>
          ))}
        </select>
      </Field>
      {method === "ABA" && (
        <>
          <Field
            error={error("abn")}
            id={`${prefix}-abn`}
            label={ht(language, "e_aba_name")}
            note={ht(language, "required")}
          >
            <input
              {...marked("abn")}
              id={`${prefix}-abn`}
              maxLength={120}
              onChange={(event) => {
                setAbaName(event.target.value);
              }}
              value={abaName}
            />
          </Field>
          <Field
            error={error("abc")}
            id={`${prefix}-abc`}
            label={ht(language, "e_aba_number")}
            note={ht(language, "required")}
          >
            <input
              {...marked("abc")}
              id={`${prefix}-abc`}
              inputMode="numeric"
              maxLength={60}
              onChange={(event) => {
                setAbaNumber(event.target.value);
              }}
              value={abaNumber}
            />
          </Field>
        </>
      )}
    </>
  );
}

/** A dialog that asks only for a reason, for steps such as Refuse or Remove. */
export function ReasonDialog({
  language,
  title,
  note,
  submitLabel,
  optional = false,
  onSave,
  onSaved,
  onClose,
}: {
  language: Language;
  title: string;
  note?: string;
  submitLabel: string;
  optional?: boolean;
  onSave: (reason: string | null) => Promise<string>;
  onSaved: (text: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { busy, failure, run } = useHrBusy(language);
  return (
    <Dialog
      busy={busy}
      closeLabel={ht(language, "cancel")}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        if (!optional && reason.trim() === "") {
          setError(ht(language, "say_why"));
          return;
        }
        setError(null);
        run(() => onSave(reason.trim() === "" ? null : reason.trim()), onSaved);
      }}
      submitLabel={submitLabel}
      title={title}
    >
      {note !== undefined && <p>{note}</p>}
      <ReasonField
        id="hr-reason"
        language={language}
        onChange={setReason}
        optional={optional}
        value={reason}
      />
      <Failure text={error ?? failure} />
    </Dialog>
  );
}
