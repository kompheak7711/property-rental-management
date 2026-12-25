// HRIS phase 6: the change windows of an employee's page (details, job, pay, ID, end date,
// contract, files). Every change adds a line; nothing is typed over. Split out of
// EmployeesPage.tsx (HR design 4).

import { useState } from "react";

import { DateInput, isDay } from "../shell/DateInput";
import { Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import {
  centsOf,
  Failure,
  Field,
  nameOf,
  ReasonField,
  useHrBusy,
} from "./common";
import {
  type Body,
  type EmployeeDetail,
  type HrApi,
  type HrChoices,
  LEAVE_TYPES,
  type LeaveType,
  type PayMethod,
  type CaretakerShift,
  type Sex,
} from "./hrClient";
import { codeText, ht, type HrTextKey } from "./text";
import {
  DOC_KINDS,
  caretakerShift,
  SEXES,
  Choice,
  NationalityField,
  type ContactBox,
  type ContactDraft,
  NO_CONTACT,
  contactProblems,
  contactBody,
  ContactFields,
  type ContractBox,
  type ContractDraft,
  NO_CONTRACT,
  contractProblems,
  ContractFields,
  JobFields,
  PayFields,
  jobBody,
  contractBody,
} from "./employeeFields";

/* ---------- Change dialogs ---------- */

type Save = (body: Body) => Promise<EmployeeDetail>;

export function DetailsDialog({
  language,
  person,
  choices,
  onSave,
  onSaved,
  onClose,
}: {
  language: Language;
  person: EmployeeDetail;
  choices: HrChoices | null;
  onSave: Save;
  onSaved: (value: EmployeeDetail) => void;
  onClose: () => void;
}) {
  const [nameEn, setNameEn] = useState(person.name_en);
  const [nameKm, setNameKm] = useState(person.name_km);
  const [phone, setPhone] = useState(person.phone ?? "");
  const [user, setUser] = useState(person.user?.actor_id ?? "");
  const [reason, setReason] = useState("");
  // DL-356: staff added before 04/12/2026 may still miss these; Change details completes them.
  const [sex, setSex] = useState<Sex | "">(person.sex ?? "");
  const [nationality, setNationality] = useState(person.nationality ?? "");
  const known = person.emergency_contact ?? null;
  const [contact, setContact] = useState<ContactDraft>(
    known === null
      ? NO_CONTACT
      : { name: known.name, relation: known.relation, phone: known.phone },
  );
  const [wrong, setWrong] = useState<Partial<Record<ContactBox, HrTextKey>>>(
    {},
  );
  const { busy, failure, run } = useHrBusy(language);
  const users = [
    ...(person.user === null
      ? []
      : [
          {
            actor_id: person.user.actor_id,
            username: person.user.username,
            display_name: person.user.display_name,
          },
        ]),
    ...(choices?.free_users ?? []),
  ];
  return (
    <Dialog
      busy={busy}
      closeLabel={ht(language, "cancel")}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        const body: Body = {
          step: "DETAILS",
          name_en: nameEn.trim(),
          name_km: nameKm.trim(),
        };
        if (phone.trim() !== "") body.phone = phone.trim();
        if (user !== "" && user !== person.user?.actor_id)
          body.user_actor_id = user;
        if (sex !== "") body.sex = sex;
        if (nationality !== "") body.nationality = nationality;
        // A contact is sent whole, and only when it changed; an empty one is left as it is.
        const typed =
          contact.name.trim() !== "" ||
          contact.relation !== "" ||
          contact.phone.trim() !== "";
        const found = typed ? contactProblems(contact) : {};
        setWrong(found);
        if (Object.keys(found).length > 0) return;
        const changed =
          known === null ||
          known.name !== contact.name.trim() ||
          known.relation !== contact.relation ||
          known.phone !== contact.phone.trim();
        if (typed && changed) body.emergency_contact = contactBody(contact);
        if (reason.trim() !== "") body.reason = reason.trim();
        run(() => onSave(body), onSaved);
      }}
      submitLabel={ht(language, "save")}
      title={ht(language, "e_edit")}
    >
      <Field id="hr-dd-en" label={ht(language, "e_name_en")}>
        <input
          id="hr-dd-en"
          maxLength={120}
          onChange={(event) => {
            setNameEn(event.target.value);
          }}
          required
          value={nameEn}
        />
      </Field>
      <Field id="hr-dd-km" label={ht(language, "e_name_km")}>
        <input
          id="hr-dd-km"
          lang="km"
          maxLength={120}
          onChange={(event) => {
            setNameKm(event.target.value);
          }}
          required
          value={nameKm}
        />
      </Field>
      <Choice
        error={null}
        id="hr-dd-sex"
        label={(code) => codeText(language, "sex_", code)}
        legend={ht(language, "e_sex")}
        note={ht(language, sex === "" ? "optional" : "required")}
        onChange={setSex}
        options={SEXES}
        value={sex}
      />
      <NationalityField
        id="hr-dd-nat"
        language={language}
        onChange={setNationality}
        required={nationality !== ""}
        value={nationality}
      />
      <Field id="hr-dd-ph" label={ht(language, "e_phone")}>
        <input
          id="hr-dd-ph"
          inputMode="tel"
          maxLength={30}
          onChange={(event) => {
            setPhone(event.target.value);
          }}
          value={phone}
        />
      </Field>
      <ContactFields
        language={language}
        onChange={setContact}
        prefix="hr-dd"
        required={known !== null}
        value={contact}
        wrong={wrong}
      />
      <Field id="hr-dd-user" label={ht(language, "e_signin")}>
        <select
          disabled={person.user !== null}
          id="hr-dd-user"
          onChange={(event) => {
            setUser(event.target.value);
          }}
          value={user}
        >
          <option value="">{ht(language, "e_no_signin")}</option>
          {users.map((one) => (
            <option key={one.actor_id} value={one.actor_id}>
              {one.display_name === null
                ? one.username
                : `${one.display_name} (${one.username})`}
            </option>
          ))}
        </select>
      </Field>
      <ReasonField
        id="hr-dd-why"
        language={language}
        onChange={setReason}
        optional
        value={reason}
      />
      <Failure text={failure} />
    </Dialog>
  );
}

export function JobDialog({
  language,
  person,
  choices,
  onSave,
  onSaved,
  onClose,
}: {
  language: Language;
  person: EmployeeDetail;
  choices: HrChoices;
  onSave: Save;
  onSaved: (value: EmployeeDetail) => void;
  onClose: () => void;
}) {
  const [job, setJob] = useState(
    person.job_title?.id ?? choices.job_titles[0]?.id ?? "",
  );
  const [shift, setShift] = useState<CaretakerShift>(
    caretakerShift(person.shift_code),
  );
  const [dayOff, setDayOff] = useState(person.usual_day_off ?? 7);
  const [from, setFrom] = useState(choices.today);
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
        if (from === "") {
          setError(ht(language, "day_bad"));
          return;
        }
        if (reason.trim() === "") {
          setError(ht(language, "say_why"));
          return;
        }
        setError(null);
        run(
          () =>
            onSave({
              step: "JOB",
              ...jobBody(choices.job_titles, job, shift, dayOff),
              effective_date: from,
              reason: reason.trim(),
            }),
          onSaved,
        );
      }}
      submitLabel={ht(language, "save")}
      title={ht(language, "e_change_job_t", nameOf(language, person))}
    >
      <JobFields
        dayOff={dayOff}
        job={job}
        jobs={choices.job_titles}
        language={language}
        prefix="hr-jd"
        setDayOff={setDayOff}
        setJob={setJob}
        setShift={setShift}
        shift={shift}
      />
      <Field
        id="hr-jd-from"
        label={ht(language, "e_from")}
        note={ht(language, "required")}
      >
        <DateInput
          id="hr-jd-from"
          language={language}
          onChange={setFrom}
          value={from}
        />
      </Field>
      <ReasonField
        id="hr-jd-why"
        language={language}
        onChange={setReason}
        value={reason}
      />
      <p className="ui-muted ui-small">{ht(language, "e_history_note")}</p>
      <Failure text={error ?? failure} />
    </Dialog>
  );
}

export function PayDialog({
  language,
  person,
  today,
  onSave,
  onSaved,
  onClose,
}: {
  language: Language;
  person: EmployeeDetail;
  today: string;
  onSave: Save;
  onSaved: (value: EmployeeDetail) => void;
  onClose: () => void;
}) {
  const pay = person.pay ?? null;
  const [salary, setSalary] = useState(
    pay === null ? "" : (pay.monthly_salary_usd_cents / 100).toFixed(2),
  );
  const [method, setMethod] = useState<PayMethod>(
    pay?.payment_method ?? "CASH_USD",
  );
  const [abaName, setAbaName] = useState(pay?.aba_account_name ?? "");
  const [abaNumber, setAbaNumber] = useState(pay?.aba_account_number ?? "");
  const [from, setFrom] = useState(
    today < person.hired_on ? person.hired_on : today,
  );
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [salaryWrong, setSalaryWrong] = useState(false);
  const { busy, failure, setFailure, run } = useHrBusy(language);
  return (
    <Dialog
      busy={busy}
      closeLabel={ht(language, "cancel")}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        const cents = centsOf(salary);
        setSalaryWrong(cents === null);
        if (cents === null) {
          // The message is at the box (UX-46), so no older one stays at the foot.
          setError(null);
          setFailure(null);
          return;
        }
        if (from === "") {
          setError(ht(language, "day_bad"));
          return;
        }
        if (reason.trim() === "") {
          setError(ht(language, "say_why"));
          return;
        }
        setError(null);
        run(
          () =>
            onSave({
              step: "PAY",
              monthly_salary_usd_cents: cents,
              payment_method: method,
              ...(method === "ABA"
                ? {
                    aba_account_name: abaName.trim(),
                    aba_account_number: abaNumber.trim(),
                  }
                : {}),
              effective_date: from,
              reason: reason.trim(),
            }),
          onSaved,
        );
      }}
      submitLabel={ht(language, "save")}
      title={ht(language, "e_change_t", nameOf(language, person))}
    >
      <PayFields
        abaName={abaName}
        abaNumber={abaNumber}
        language={language}
        method={method}
        prefix="hr-pd"
        salary={salary}
        salaryError={salaryWrong ? ht(language, "amount_bad") : null}
        setAbaName={setAbaName}
        setAbaNumber={setAbaNumber}
        setMethod={setMethod}
        setSalary={(value) => {
          setSalary(value);
          if (centsOf(value) !== null) setSalaryWrong(false);
        }}
      />
      <Field
        id="hr-pd-from"
        label={ht(language, "e_from")}
        note={ht(language, "required")}
      >
        <DateInput
          id="hr-pd-from"
          language={language}
          onChange={setFrom}
          value={from}
        />
      </Field>
      <ReasonField
        id="hr-pd-why"
        language={language}
        onChange={setReason}
        value={reason}
      />
      <Failure text={error ?? failure} />
    </Dialog>
  );
}

export function IdentityDialog({
  language,
  person,
  onSave,
  onSaved,
  onClose,
}: {
  language: Language;
  person: EmployeeDetail;
  onSave: Save;
  onSaved: (value: EmployeeDetail) => void;
  onClose: () => void;
}) {
  const identity = person.identity ?? null;
  const [type, setType] = useState(identity?.id_type ?? "NATIONAL_ID");
  const [number, setNumber] = useState(identity?.id_number ?? "");
  const [birth, setBirth] = useState(identity?.date_of_birth ?? "");
  const [birthPlace, setBirthPlace] = useState(identity?.place_of_birth ?? "");
  const [nssf, setNssf] = useState(identity?.nssf_number ?? "");
  const [address, setAddress] = useState(identity?.home_address ?? "");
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
        if (reason.trim() === "") {
          setError(ht(language, "say_why"));
          return;
        }
        setError(null);
        const body: Body = {
          step: "IDENTITY",
          id_type: type,
          reason: reason.trim(),
        };
        if (number.trim() !== "") body.id_number = number.trim();
        if (birth !== "") body.date_of_birth = birth;
        if (birthPlace.trim() !== "") body.place_of_birth = birthPlace.trim();
        if (nssf.trim() !== "") body.nssf_number = nssf.trim();
        if (address.trim() !== "") body.home_address = address.trim();
        run(() => onSave(body), onSaved);
      }}
      submitLabel={ht(language, "save")}
      title={ht(language, "e_change_id")}
    >
      <Field id="hr-id-type" label={ht(language, "e_id_type")}>
        <select
          id="hr-id-type"
          onChange={(event) => {
            setType(event.target.value);
          }}
          value={type}
        >
          {(["NATIONAL_ID", "PASSPORT", "OTHER"] as const).map((code) => (
            <option key={code} value={code}>
              {codeText(language, "id_", code)}
            </option>
          ))}
        </select>
      </Field>
      <Field
        id="hr-id-no"
        label={ht(language, "e_id")}
        note={ht(language, "optional")}
      >
        <input
          id="hr-id-no"
          maxLength={60}
          onChange={(event) => {
            setNumber(event.target.value);
          }}
          value={number}
        />
      </Field>
      <Field
        id="hr-id-dob"
        label={ht(language, "e_birth")}
        note={ht(language, "optional")}
      >
        <DateInput
          id="hr-id-dob"
          language={language}
          onChange={setBirth}
          value={birth}
        />
      </Field>
      <Field
        id="hr-id-pob"
        label={ht(language, "e_birth_place")}
        note={ht(language, "optional")}
      >
        <input
          id="hr-id-pob"
          maxLength={200}
          onChange={(event) => {
            setBirthPlace(event.target.value);
          }}
          value={birthPlace}
        />
      </Field>
      <Field
        id="hr-id-nssf"
        label={ht(language, "e_nssf")}
        note={ht(language, "optional")}
      >
        <input
          id="hr-id-nssf"
          maxLength={30}
          onChange={(event) => {
            setNssf(event.target.value);
          }}
          value={nssf}
        />
      </Field>
      <Field
        id="hr-id-addr"
        label={ht(language, "e_address")}
        note={ht(language, "optional")}
      >
        <textarea
          id="hr-id-addr"
          maxLength={500}
          onChange={(event) => {
            setAddress(event.target.value);
          }}
          rows={2}
          value={address}
        />
      </Field>
      <ReasonField
        id="hr-id-why"
        language={language}
        onChange={setReason}
        value={reason}
      />
      <Failure text={error ?? failure} />
    </Dialog>
  );
}

export function LeaveDialog({
  language,
  person,
  today,
  onSave,
  onSaved,
  onClose,
}: {
  language: Language;
  person: EmployeeDetail;
  today: string;
  onSave: Save;
  onSaved: (value: EmployeeDetail, day: string) => void;
  onClose: () => void;
}) {
  const [day, setDay] = useState(today);
  // DL-356 (picture OK 04/12/2026): why they left is required; the note is optional.
  const [leaveType, setLeaveType] = useState<LeaveType | "">("");
  const [typeMissing, setTypeMissing] = useState(false);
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
        setTypeMissing(leaveType === "");
        if (day === "") {
          setError(ht(language, "day_bad"));
          return;
        }
        setError(null);
        if (leaveType === "") return;
        run(
          () =>
            onSave({
              step: "LEAVE",
              effective_date: day,
              leave_type: leaveType,
              ...(reason.trim() === "" ? {} : { reason: reason.trim() }),
            }),
          (value) => {
            onSaved(value, day);
          },
        );
      }}
      submitLabel={ht(language, "e_set_end")}
      title={ht(language, "e_set_end_t", nameOf(language, person))}
    >
      <Field
        id="hr-lv-day"
        label={ht(language, "e_end")}
        note={ht(language, "required")}
      >
        <DateInput
          id="hr-lv-day"
          language={language}
          min={person.hired_on}
          onChange={setDay}
          value={day}
        />
      </Field>
      <p>{ht(language, "e_end_note")}</p>
      {person.user !== null && (
        <p className="ui-muted">
          {ht(
            language,
            "e_end_signin",
            person.user.display_name ?? person.user.username,
          )}
        </p>
      )}
      <Choice
        error={typeMissing ? ht(language, "lv_miss_type") : null}
        id="hr-lv-type"
        label={(code) => codeText(language, "lt_", code)}
        legend={ht(language, "e_leave_type")}
        note={ht(language, "required")}
        onChange={(code) => {
          setLeaveType(code);
          setTypeMissing(false);
        }}
        options={LEAVE_TYPES}
        value={leaveType}
      />
      <ReasonField
        id="hr-lv-why"
        label={ht(language, "e_note")}
        language={language}
        onChange={setReason}
        optional
        value={reason}
      />
      <Failure text={error ?? failure} />
    </Dialog>
  );
}

export function ContractDialog({
  language,
  person,
  today,
  onSave,
  onSaved,
  onClose,
}: {
  language: Language;
  person: EmployeeDetail;
  today: string;
  onSave: Save;
  onSaved: (value: EmployeeDetail) => void;
  onClose: () => void;
}) {
  const current = person.contract ?? null;
  // The first contract of someone added before 04/12/2026 starts on their start date.
  const [start, setStart] = useState(
    current === null ? person.hired_on : today,
  );
  const [contract, setContract] = useState<ContractDraft>(NO_CONTRACT);
  const [reason, setReason] = useState("");
  const [wrong, setWrong] = useState<
    Partial<Record<ContractBox | "cts", HrTextKey>>
  >({});
  const { busy, failure, run } = useHrBusy(language);
  const name = nameOf(language, person);
  return (
    <Dialog
      busy={busy}
      closeLabel={ht(language, "cancel")}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        const found: Partial<Record<ContractBox | "cts", HrTextKey>> =
          contractProblems(contract, start);
        if (!isDay(start)) found.cts = "ae_miss_start";
        setWrong(found);
        if (Object.keys(found).length > 0) return;
        run(
          () =>
            onSave({
              step: "CONTRACT",
              effective_date: start,
              ...contractBody(contract),
              ...(reason.trim() === "" ? {} : { reason: reason.trim() }),
            }),
          onSaved,
        );
      }}
      submitLabel={ht(
        language,
        current === null ? "e_add_contract" : "e_new_contract",
      )}
      title={ht(
        language,
        current === null ? "e_add_contract_t" : "e_new_contract_t",
        name,
      )}
    >
      {current !== null && (
        <p className="ui-muted">{ht(language, "e_new_contract_note")}</p>
      )}
      <Field
        error={wrong.cts === undefined ? null : ht(language, wrong.cts)}
        id="hr-co-start"
        label={ht(language, "e_contract_start")}
        note={ht(language, "required")}
      >
        <DateInput
          describedBy={wrong.cts === undefined ? undefined : "hr-co-start-e"}
          id="hr-co-start"
          invalid={wrong.cts !== undefined}
          language={language}
          max={person.left_on ?? undefined}
          min={person.hired_on}
          onChange={setStart}
          value={start}
        />
      </Field>
      <ContractFields
        language={language}
        onChange={setContract}
        prefix="hr-co"
        value={contract}
        wrong={wrong}
      />
      <ReasonField
        id="hr-co-why"
        label={ht(language, "e_note")}
        language={language}
        onChange={setReason}
        optional
        value={reason}
      />
      <Failure text={failure} />
    </Dialog>
  );
}

export function FileDialog({
  language,
  propertyId,
  api,
  person,
  onSaved,
  onClose,
}: {
  language: Language;
  propertyId: string;
  api: HrApi;
  person: EmployeeDetail;
  onSaved: (value: EmployeeDetail, title: string) => void;
  onClose: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<(typeof DOC_KINDS)[number]>("CONTRACT");
  const [title, setTitle] = useState("");
  const [expires, setExpires] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { busy, failure, run } = useHrBusy(language);
  return (
    <Dialog
      busy={busy}
      closeLabel={ht(language, "cancel")}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        const named =
          title.trim() === "" ? codeText(language, "dk_", kind) : title.trim();
        if (file === null) {
          setError(ht(language, "e_doc_types"));
          return;
        }
        setError(null);
        run(
          () =>
            api.addDocument(propertyId, person.employee_id, file, {
              kind,
              title: named,
              ...(expires === "" ? {} : { expires_on: expires }),
            }),
          (value) => {
            onSaved(value, named);
          },
        );
      }}
      submitLabel={ht(language, "e_add_file")}
      title={ht(language, "e_add_file")}
    >
      <Field id="hr-fd-kind" label={ht(language, "e_doc_kind")}>
        <select
          id="hr-fd-kind"
          onChange={(event) => {
            setKind(event.target.value as (typeof DOC_KINDS)[number]);
          }}
          value={kind}
        >
          {DOC_KINDS.map((code) => (
            <option key={code} value={code}>
              {codeText(language, "dk_", code)}
            </option>
          ))}
        </select>
      </Field>
      <Field
        id="hr-fd-title"
        label={ht(language, "e_doc_title")}
        note={ht(language, "optional")}
      >
        <input
          id="hr-fd-title"
          maxLength={120}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
          value={title}
        />
      </Field>
      <Field
        id="hr-fd-file"
        label={ht(language, "e_file")}
        help={ht(language, "e_doc_types")}
        note={ht(language, "required")}
      >
        <input
          accept="image/jpeg,image/png,application/pdf"
          id="hr-fd-file"
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
          }}
          className="hr-file"
          type="file"
        />
      </Field>
      <Field
        id="hr-fd-exp"
        label={ht(language, "e_doc_expires")}
        note={ht(language, "optional")}
      >
        <DateInput
          id="hr-fd-exp"
          language={language}
          onChange={setExpires}
          value={expires}
        />
      </Field>
      <p className="ui-muted ui-small">{ht(language, "e_docs_note")}</p>
      <Failure text={error ?? failure} />
    </Dialog>
  );
}
