// HRIS phase 6 and HR design 2 (DL-356): the Add employee form, in the approved picture's groups.
// Split out of EmployeesPage.tsx (HR design 4); shared by Employees and the HR overview.

import { type FormEvent, useState } from "react";

import { DateInput, isDay } from "../shell/DateInput";
import { Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import { centsOf, Failure, Field, useHrBusy } from "./common";
import {
  type Body,
  type EmployeeDetail,
  type HrApi,
  type HrChoices,
  type PayMethod,
  type CaretakerShift,
  type Sex,
} from "./hrClient";
import { CAMBODIA } from "./countries";
import { codeText, ht, type HrTextKey } from "./text";
import {
  ID_TYPES,
  ID_PHOTO_MAX_BYTES,
  ID_PHOTO_TYPES,
  base64Of,
  SEXES,
  Choice,
  NationalityField,
  type ContactBox,
  type ContactDraft,
  NO_CONTACT,
  contactBody,
  contactProblems,
  ContactFields,
  type ContractBox,
  type ContractDraft,
  NO_CONTRACT,
  contractBody,
  contractProblems,
  ContractFields,
  jobBody,
  JobFields,
  PayFields,
} from "./employeeFields";

/* ---------- Add employee ---------- */

/** The Add employee boxes that can be marked wrong (HR design fix 4, DL-359). */
type AddBox =
  | "en"
  | "km"
  | "sex"
  | "start"
  | "idn"
  | "dob"
  | "pob"
  | "addr"
  | "photo"
  | "sal"
  | ContactBox
  | ContractBox;

/** The message of each box that is wrong. */
type Marks = Partial<Record<AddBox, HrTextKey>>;

export function AddEmployeeDialog({
  language,
  propertyId,
  api,
  choices,
  onClose,
  onSaved,
}: {
  language: Language;
  propertyId: string;
  api: HrApi;
  choices: HrChoices;
  onClose: () => void;
  onSaved: (made: EmployeeDetail) => void;
}) {
  const [nameEn, setNameEn] = useState("");
  const [nameKm, setNameKm] = useState("");
  const [sex, setSex] = useState<Sex | "">("");
  const [nationality, setNationality] = useState(CAMBODIA);
  const [phone, setPhone] = useState("");
  const [job, setJob] = useState(choices.job_titles[0]?.id ?? "");
  const [shift, setShift] = useState<CaretakerShift>("MORNING");
  const [dayOff, setDayOff] = useState(7);
  const [start, setStart] = useState(choices.today);
  const [idType, setIdType] =
    useState<(typeof ID_TYPES)[number]>("NATIONAL_ID");
  const [idNumber, setIdNumber] = useState("");
  const [idEnd, setIdEnd] = useState("");
  const [birth, setBirth] = useState("");
  const [birthPlace, setBirthPlace] = useState("");
  const [nssf, setNssf] = useState("");
  const [address, setAddress] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [contact, setContact] = useState<ContactDraft>(NO_CONTACT);
  const [contract, setContract] = useState<ContractDraft>(NO_CONTRACT);
  const [hireAgain, setHireAgain] = useState(false);
  const [user, setUser] = useState("");
  const [salary, setSalary] = useState("");
  const [method, setMethod] = useState<PayMethod>("CASH_USD");
  const [abaName, setAbaName] = useState("");
  const [abaNumber, setAbaNumber] = useState("");
  const [error, setError] = useState<string | null>(null);
  // HR design fix 4 (DL-359, the owner's rule DL-317): each empty or wrong box is marked red
  // with its own message; the shared error summary (ErrorSummaries) lists them at the top.
  const [marks, setMarks] = useState<Marks>({});
  const { busy, failure, setFailure, run } = useHrBusy(language);
  // An empty salary is allowed: it can be set later.
  const withPay = choices.can_change_salaries && salary.trim() !== "";
  const cents = centsOf(salary);
  /** Every box that is wrong now. `shown` holds the marks on the screen, for two dates that
   * cannot be compared while one of them is half typed. */
  const problems = (shown?: Marks): Marks => {
    const found: Marks = {
      ...contactProblems(contact),
      ...contractProblems(contract, start, shown),
    };
    if (nameEn.trim() === "") found.en = "ae_miss_name_en";
    if (nameKm.trim() === "") found.km = "ae_miss_name_km";
    if (sex === "") found.sex = "ae_miss_sex";
    if (!isDay(start)) found.start = "ae_miss_start";
    if (idNumber.trim() === "") found.idn = "ae_miss_id_number";
    if (!isDay(birth)) found.dob = "ae_miss_birth";
    if (birthPlace.trim() === "") found.pob = "ae_miss_birth_place";
    if (address.trim() === "") found.addr = "ae_miss_address";
    if (photo === null) found.photo = "ae_miss_photo";
    else if (photo.size > ID_PHOTO_MAX_BYTES) found.photo = "e_id_photo_big";
    else if (!ID_PHOTO_TYPES.includes(photo.type))
      found.photo = "e_id_photo_note";
    if (withPay && cents === null) found.sal = "amount_bad";
    return found;
  };
  // UX-46: only a press sets a mark. It goes as soon as its box is right, without a new press,
  // and while it stays its message says what is wrong now.
  const now = problems(marks);
  const wrong: Marks = {};
  for (const box of Object.keys(marks) as AddBox[])
    if (now[box] !== undefined) wrong[box] = now[box];
  if ((Object.keys(marks) as AddBox[]).some((box) => wrong[box] !== marks[box]))
    setMarks(wrong);
  const boxError = (box: AddBox) => {
    const key = wrong[box];
    return key === undefined ? null : ht(language, key);
  };
  const marked = (box: AddBox, id: string) =>
    wrong[box] === undefined
      ? {}
      : { "aria-invalid": true, "aria-describedby": `${id}-e` };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    // A press the form refuses leaves no older message of the server at the foot.
    setFailure(null);
    const found = problems();
    setMarks(found);
    if (job === "") {
      setError(ht(language, "e_no_jobs"));
      return;
    }
    if (Object.keys(found).length > 0 || photo === null || sex === "") return;
    const idPhoto = photo;
    const body: Body = {
      name_en: nameEn.trim(),
      name_km: nameKm.trim(),
      sex,
      nationality,
      ...jobBody(choices.job_titles, job, shift, dayOff),
      start_date: start,
      identity: {
        id_type: idType,
        id_number: idNumber.trim(),
        date_of_birth: birth,
        place_of_birth: birthPlace.trim(),
        home_address: address.trim(),
        ...(nssf.trim() === "" ? {} : { nssf_number: nssf.trim() }),
      },
      emergency_contact: contactBody(contact),
      contract: contractBody(contract),
    };
    if (idEnd !== "") body.id_expires_on = idEnd;
    if (hireAgain) body.hire_again = true;
    if (phone.trim() !== "") body.phone = phone.trim();
    if (user !== "") body.user_actor_id = user;
    if (withPay) {
      body.pay = {
        monthly_salary_usd_cents: cents,
        payment_method: method,
        ...(method === "ABA"
          ? {
              aba_account_name: abaName.trim(),
              aba_account_number: abaNumber.trim(),
            }
          : {}),
      };
    }
    run(async () => {
      body.id_photo = {
        file_name: idPhoto.name,
        media_type: idPhoto.type,
        content_base64: await base64Of(idPhoto),
      };
      return api.addEmployee(propertyId, body);
    }, onSaved);
  };
  return (
    <Dialog
      busy={busy}
      closeLabel={ht(language, "cancel")}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={ht(language, "e_add")}
      title={ht(language, "e_add_t")}
    >
      {choices.job_titles.length === 0 && (
        <p className="ui-notice warn">{ht(language, "e_no_jobs")}</p>
      )}
      {/* HR design PR 2 (DL-356, picture OK 04/12/2026): the boxes in the picture's groups. */}
      <h4>{ht(language, "e_who_head")}</h4>
      <Field
        error={boxError("en")}
        id="hr-ae-en"
        label={ht(language, "e_name_en")}
        note={ht(language, "required")}
      >
        <input
          {...marked("en", "hr-ae-en")}
          id="hr-ae-en"
          maxLength={120}
          onChange={(event) => {
            setNameEn(event.target.value);
          }}
          value={nameEn}
        />
      </Field>
      <Field
        error={boxError("km")}
        id="hr-ae-km"
        label={ht(language, "e_name_km")}
        note={ht(language, "required")}
      >
        <input
          {...marked("km", "hr-ae-km")}
          id="hr-ae-km"
          lang="km"
          maxLength={120}
          onChange={(event) => {
            setNameKm(event.target.value);
          }}
          value={nameKm}
        />
      </Field>
      <Choice
        error={boxError("sex")}
        id="hr-ae-sex"
        label={(code) => codeText(language, "sex_", code)}
        legend={ht(language, "e_sex")}
        note={ht(language, "required")}
        onChange={setSex}
        options={SEXES}
        value={sex}
      />
      <NationalityField
        id="hr-ae-nat"
        language={language}
        onChange={setNationality}
        required
        value={nationality}
      />
      <Field
        error={boxError("dob")}
        id="hr-ae-dob"
        label={ht(language, "e_birth")}
        note={ht(language, "required")}
      >
        <DateInput
          describedBy={wrong.dob === undefined ? undefined : "hr-ae-dob-e"}
          id="hr-ae-dob"
          invalid={wrong.dob !== undefined}
          language={language}
          onChange={setBirth}
          value={birth}
        />
      </Field>
      <Field
        error={boxError("pob")}
        id="hr-ae-pob"
        label={ht(language, "e_birth_place")}
        note={ht(language, "required")}
      >
        <input
          {...marked("pob", "hr-ae-pob")}
          id="hr-ae-pob"
          maxLength={200}
          onChange={(event) => {
            setBirthPlace(event.target.value);
          }}
          value={birthPlace}
        />
      </Field>
      <h4>{ht(language, "e_id_head")}</h4>
      <Field
        id="hr-ae-idt"
        label={ht(language, "e_id_type")}
        note={ht(language, "required")}
      >
        <select
          id="hr-ae-idt"
          onChange={(event) => {
            setIdType(event.target.value as (typeof ID_TYPES)[number]);
          }}
          value={idType}
        >
          {ID_TYPES.map((code) => (
            <option key={code} value={code}>
              {codeText(language, "id_", code)}
            </option>
          ))}
        </select>
      </Field>
      <Field
        error={boxError("idn")}
        id="hr-ae-idn"
        label={ht(language, "e_id_number")}
        note={ht(language, "required")}
      >
        <input
          {...marked("idn", "hr-ae-idn")}
          id="hr-ae-idn"
          maxLength={40}
          onChange={(event) => {
            setIdNumber(event.target.value);
            setHireAgain(false);
          }}
          value={idNumber}
        />
      </Field>
      <Field
        id="hr-ae-idend"
        label={ht(language, "e_id_end")}
        note={ht(language, "optional")}
      >
        <DateInput
          id="hr-ae-idend"
          language={language}
          onChange={setIdEnd}
          value={idEnd}
        />
      </Field>
      <Field
        id="hr-ae-nssf"
        label={ht(language, "e_nssf")}
        note={ht(language, "optional")}
      >
        <input
          id="hr-ae-nssf"
          maxLength={30}
          onChange={(event) => {
            setNssf(event.target.value);
          }}
          value={nssf}
        />
      </Field>
      <Field
        error={boxError("photo")}
        id="hr-ae-photo"
        label={ht(language, "e_id_photo")}
        note={ht(language, "required")}
        help={ht(language, "e_id_photo_note")}
      >
        <input
          {...marked("photo", "hr-ae-photo")}
          accept="image/jpeg,image/png,application/pdf"
          id="hr-ae-photo"
          onChange={(event) => {
            setPhoto(event.target.files?.[0] ?? null);
          }}
          className="hr-file"
          type="file"
        />
      </Field>
      <h4>{ht(language, "e_reach_head")}</h4>
      <Field
        id="hr-ae-ph"
        label={ht(language, "e_phone")}
        note={ht(language, "optional")}
      >
        <input
          id="hr-ae-ph"
          inputMode="tel"
          maxLength={30}
          onChange={(event) => {
            setPhone(event.target.value);
          }}
          value={phone}
        />
      </Field>
      <Field
        error={boxError("addr")}
        id="hr-ae-addr"
        label={ht(language, "e_address")}
        note={ht(language, "required")}
      >
        <textarea
          {...marked("addr", "hr-ae-addr")}
          id="hr-ae-addr"
          maxLength={300}
          onChange={(event) => {
            setAddress(event.target.value);
          }}
          rows={2}
          value={address}
        />
      </Field>
      <ContactFields
        language={language}
        onChange={setContact}
        prefix="hr-ae"
        required
        value={contact}
        wrong={wrong}
      />
      <h4>{ht(language, "e_job_head")}</h4>
      <JobFields
        dayOff={dayOff}
        job={job}
        jobs={choices.job_titles}
        language={language}
        prefix="hr-ae"
        setDayOff={setDayOff}
        setJob={setJob}
        setShift={setShift}
        shift={shift}
      />
      <Field
        error={boxError("start")}
        id="hr-ae-start"
        label={ht(language, "e_start")}
        note={ht(language, "required")}
      >
        <DateInput
          describedBy={wrong.start === undefined ? undefined : "hr-ae-start-e"}
          id="hr-ae-start"
          invalid={wrong.start !== undefined}
          language={language}
          onChange={setStart}
          value={start}
        />
      </Field>
      <ContractFields
        language={language}
        onChange={setContract}
        prefix="hr-ae"
        value={contract}
        wrong={wrong}
      />
      <h4>{ht(language, "e_pay_signin_head")}</h4>
      <Field
        id="hr-ae-user"
        label={ht(language, "e_signin")}
        note={ht(language, "optional")}
      >
        <select
          id="hr-ae-user"
          onChange={(event) => {
            setUser(event.target.value);
          }}
          value={user}
        >
          <option value="">{ht(language, "e_no_signin")}</option>
          {choices.free_users.map((one) => (
            <option key={one.actor_id} value={one.actor_id}>
              {one.display_name === null
                ? one.username
                : `${one.display_name} (${one.username})`}
            </option>
          ))}
        </select>
      </Field>
      {choices.can_change_salaries ? (
        <>
          <p className="ui-muted ui-small">{ht(language, "e_pay_first")}</p>
          <PayFields
            abaName={abaName}
            abaNumber={abaNumber}
            language={language}
            method={method}
            prefix="hr-ae"
            salary={salary}
            salaryError={boxError("sal")}
            setAbaName={setAbaName}
            setAbaNumber={setAbaNumber}
            setMethod={setMethod}
            setSalary={setSalary}
          />
        </>
      ) : (
        <p className="ui-muted ui-small">{ht(language, "e_pay_later")}</p>
      )}
      {(hireAgain || (failure ?? "").includes("Hire again?")) && (
        <label className="ui-chk">
          <input
            checked={hireAgain}
            id="hr-ae-again"
            onChange={(event) => {
              setHireAgain(event.target.checked);
            }}
            type="checkbox"
          />
          {ht(language, "e_hire_again")}
        </label>
      )}
      <Failure text={error ?? failure} />
    </Dialog>
  );
}
