// HRIS phase 6 (mock-up v69, DESIGN.md "Users and access, Employees, Salary loans, Payroll"):
// Human resources › Employees. The list (Active, Past employees), Add employee and New staff
// from Telegram; one employee's page is EmployeeView.tsx. HR design 4 (DL-360, picture approved
// 04/12/2026): each person has their initials, phone and start or last day under the name, and
// the list has a search, a job filter and a count. Every change adds a line; nothing is typed
// over or deleted. The server checks every right again.

import { type FormEvent, useCallback, useMemo, useState } from "react";

import { useRead } from "../ledger/LedgerPage";
import { dayText, momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { openPageInAddress, useHashDetail } from "../shell/useHashPage";
import { Chip, Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import {
  Done,
  Failure,
  Field,
  Initials,
  money,
  nameOf,
  NoProperty,
  shiftText,
  useCardLabels,
  useHrBusy,
  Waiting,
} from "./common";
import {
  type Employee,
  type HrApi,
  hrApi as defaultHrApi,
  type HrChoices,
  type JobTitle,
  type ReportRole,
  type StaffRequest,
} from "./hrClient";
import { codeText, ht } from "./text";
import { PageHead } from "../shell/pageHead";
import { AddEmployeeDialog } from "./AddEmployeeDialog";
import { EmployeeView } from "./EmployeeView";
import { ROLES, ReasonDialog } from "./employeeFields";

export interface EmployeesPageProps {
  language: Language;
  propertyId: string;
  active: boolean;
  capabilities: ReadonlySet<string> | null;
  api?: HrApi;
}

export function EmployeesPage({
  language,
  propertyId,
  active,
  capabilities,
  api = defaultHrApi,
}: EmployeesPageProps) {
  const detail = useHashDetail("employees");
  const ready = active && propertyId !== "";
  const readList = useCallback(
    () => api.employees(propertyId),
    [api, propertyId],
  );
  const readChoices = useCallback(
    () => api.choices(propertyId),
    [api, propertyId],
  );
  const list = useRead<Employee[]>(ready && detail === null, readList);
  const choices = useRead<HrChoices>(ready, readChoices);
  if (propertyId === "") return <NoProperty language={language} />;
  if (detail !== null) {
    return (
      <EmployeeView
        api={api}
        capabilities={capabilities}
        choices={choices.data}
        employeeId={detail}
        key={detail}
        language={language}
        propertyId={propertyId}
      />
    );
  }
  return (
    <EmployeeList
      api={api}
      choices={choices.data}
      language={language}
      list={list}
      onChoicesChanged={choices.reload}
      propertyId={propertyId}
    />
  );
}

/** HR design 4 (DL-360): "Starts 15/12" or "Last day 31/12" under the name, else nothing. */
function WhenLine({
  language,
  person,
  after,
}: {
  language: Language;
  person: Employee;
  after: boolean;
}) {
  const text =
    person.state === "STARTS_LATER"
      ? ht(language, "e_starts", dayText(person.hired_on).slice(0, 5))
      : person.state === "LEAVING" && person.left_on !== null
        ? ht(language, "e_last_day", dayText(person.left_on).slice(0, 5))
        : person.state === "LEFT" && person.left_on !== null
          ? ht(language, "e_left_on", dayText(person.left_on))
          : "";
  if (text === "") return null;
  const tone =
    person.state === "STARTS_LATER"
      ? " info"
      : person.state === "LEAVING"
        ? " warn"
        : "";
  return (
    <>
      {after && " · "}
      <span className={`hr-when${tone}`}>{text}</span>
    </>
  );
}

function EmployeeList({
  language,
  propertyId,
  api,
  list,
  choices,
  onChoicesChanged,
}: {
  language: Language;
  propertyId: string;
  api: HrApi;
  list: { data: Employee[] | null; failed: boolean; reload: () => void };
  choices: HrChoices | null;
  onChoicesChanged: () => void;
}) {
  const [view, setView] = useState<"active" | "left">("active");
  const cardLabels = useCardLabels();
  const [adding, setAdding] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const canManage = choices?.can_manage === true;
  const readRequests = useCallback(
    () => api.staffRequests(propertyId),
    [api, propertyId],
  );
  const requests = useRead<StaffRequest[]>(canManage, readRequests);
  // HR design 4 (DL-360): the search looks in both names, the phone and the Employee ID.
  const [search, setSearch] = useState("");
  const [job, setJob] = useState("");
  const inView = (list.data ?? []).filter((person) =>
    view === "left" ? person.state === "LEFT" : person.state !== "LEFT",
  );
  const jobs = useMemo(() => {
    const found = new Map<string, JobTitle>();
    for (const person of list.data ?? [])
      if (person.job_title !== null)
        found.set(person.job_title.id, person.job_title);
    return [...found.values()];
  }, [list.data]);
  const words = search.trim().toLowerCase();
  const digits = words.replace(/[^\d]/g, "");
  const people = inView.filter(
    (person) =>
      (job === "" || person.job_title?.id === job) &&
      (words === "" ||
        person.name_en.toLowerCase().includes(words) ||
        person.name_km.includes(search.trim()) ||
        person.employee_code.toLowerCase().includes(words) ||
        (digits !== "" &&
          (person.phone ?? "").replace(/[^\d]/g, "").includes(digits))),
  );
  return (
    <>
      <Done text={done} />
      {/* HR design fix 1 (DL-359): the shell shows the page title once; the page sends only its
          short line and its button. */}
      <PageHead
        actions={
          canManage && (
            <button
              className="ui-btn primary"
              onClick={() => {
                setDone(null);
                setAdding(true);
              }}
              type="button"
            >
              <Icon name="userplus" small />
              {ht(language, "e_add")}
            </button>
          )
        }
        sub={<p>{ht(language, "e_sub")}</p>}
      />
      {canManage &&
        requests.data !== null &&
        requests.data.length > 0 &&
        list.data !== null && (
          <StaffRequests
            api={api}
            choices={choices}
            employees={list.data}
            language={language}
            onDone={(text) => {
              setDone(text);
              requests.reload();
              list.reload();
            }}
            propertyId={propertyId}
            requests={requests.data}
          />
        )}
      <section aria-labelledby="hr-e-list" className="ui-card pad0">
        <div className="ui-filters">
          <h2 className="ui-sr" id="hr-e-list">
            {ht(language, "e_title")}
          </h2>
          <div
            aria-label={ht(language, "e_title")}
            className="ui-seg"
            role="group"
          >
            {(["active", "left"] as const).map((which) => (
              <button
                aria-pressed={view === which}
                key={which}
                onClick={() => {
                  setView(which);
                }}
                type="button"
              >
                {ht(language, which === "active" ? "e_active" : "e_left")}
              </button>
            ))}
          </div>
          <input
            aria-label={ht(language, "e_search")}
            className="ui-search"
            maxLength={100}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
            placeholder={ht(language, "e_search_hint")}
            type="search"
            value={search}
          />
          <label className="hr-jobpick">
            <span>{ht(language, "e_job_filter")}</span>
            <select
              className="ui-sel"
              onChange={(event) => {
                setJob(event.target.value);
              }}
              value={job}
            >
              <option value="">{ht(language, "e_all_jobs")}</option>
              {jobs.map((one) => (
                <option key={one.id} value={one.id}>
                  {nameOf(language, one)}
                </option>
              ))}
            </select>
          </label>
          {list.data !== null && (
            <span aria-live="polite" className="hr-count">
              {ht(
                language,
                view === "active"
                  ? "e_count_active"
                  : people.length === 1
                    ? "e_count_left_1"
                    : "e_count_left",
                people.length,
              )}
            </span>
          )}
        </div>
        {list.data === null ? (
          <Waiting
            failed={list.failed}
            language={language}
            onRetry={list.reload}
          />
        ) : people.length === 0 ? (
          <p className="ui-empty">
            {ht(language, inView.length === 0 ? "e_none" : "e_no_match")}
          </p>
        ) : (
          <div className="ui-tablewrap">
            <table className="ui-table ui-rowcards hr-cards" ref={cardLabels}>
              <thead>
                <tr>
                  <th scope="col">{ht(language, "e_person")}</th>
                  <th className="hr-code" scope="col">
                    {ht(language, "e_code")}
                  </th>
                  <th scope="col">{ht(language, "e_job")}</th>
                  <th scope="col">{ht(language, "e_shift")}</th>
                  <th scope="col">{ht(language, "e_start")}</th>
                  <th scope="col">{ht(language, "e_telegram")}</th>
                  {people.some((person) => person.pay !== undefined) && (
                    <th className="r" scope="col">
                      {ht(language, "e_salary")}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {people.map((person) => (
                  <tr
                    className="ui-row"
                    key={person.employee_id}
                    onClick={() => {
                      openPageInAddress("employees", false, person.employee_id);
                    }}
                  >
                    <td className="ui-rc-title">
                      <span className="hr-who">
                        <Initials person={person} />
                        <span className="hr-who-text">
                          <button
                            className="ui-btn link"
                            onClick={(event) => {
                              event.stopPropagation();
                              openPageInAddress(
                                "employees",
                                false,
                                person.employee_id,
                              );
                            }}
                            type="button"
                          >
                            {nameOf(language, person)}
                          </button>
                          <span className="ui-sub2">
                            {person.phone !== null && (
                              <span className="ui-num">{person.phone}</span>
                            )}
                            <WhenLine
                              after={person.phone !== null}
                              language={language}
                              person={person}
                            />
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className="ui-num hr-code">{person.employee_code}</td>
                    <td>
                      {person.job_title === null
                        ? ""
                        : nameOf(language, person.job_title)}
                    </td>
                    {/* HR design (DL-359): "Office hours (7:00–11:00, 13:00–17:00)"
                        wraps, so the Salary column stays in view on a laptop. */}
                    <td className="wrap">
                      {shiftText(language, person.shift_code)}
                    </td>
                    <td className="ui-num">{dayText(person.hired_on)}</td>
                    <td>
                      {person.telegram.length > 0 ? (
                        <Chip tone="ok">{ht(language, "e_tg_linked")}</Chip>
                      ) : (
                        <Chip tone="neutral">{ht(language, "e_tg_none")}</Chip>
                      )}
                    </td>
                    {people.some((one) => one.pay !== undefined) && (
                      <td className="r ui-num">
                        {person.pay === null || person.pay === undefined
                          ? ""
                          : money(person.pay.monthly_salary_usd_cents)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="ui-tfoot ui-muted">{ht(language, "e_never")}</p>
      </section>
      {adding && choices !== null && (
        <AddEmployeeDialog
          api={api}
          choices={choices}
          language={language}
          onClose={() => {
            setAdding(false);
          }}
          onSaved={(made) => {
            setAdding(false);
            setDone(ht(language, "e_added", nameOf(language, made)));
            list.reload();
            onChoicesChanged();
          }}
          propertyId={propertyId}
        />
      )}
    </>
  );
}

/* ---------- New staff from Telegram ---------- */

function StaffRequests({
  language,
  propertyId,
  api,
  requests,
  employees,
  choices,
  onDone,
}: {
  language: Language;
  propertyId: string;
  api: HrApi;
  requests: StaffRequest[];
  employees: Employee[];
  choices: HrChoices | null;
  onDone: (text: string) => void;
}) {
  const [linking, setLinking] = useState<StaffRequest | null>(null);
  const [refusing, setRefusing] = useState<StaffRequest | null>(null);
  return (
    <section aria-labelledby="hr-sr" className="ui-card">
      <h2 id="hr-sr">
        {ht(language, "sr_title")}{" "}
        <span className="ui-count ui-num">{requests.length}</span>
      </h2>
      <p className="ui-muted">{ht(language, "sr_sub")}</p>
      <ul className="ui-ulist">
        {requests.map((one) => (
          <li key={one.request_id}>
            <span>
              {ht(
                language,
                "sr_asked",
                one.given_name,
                one.phone ?? String(one.telegram_user_id),
                momentText(one.received_at),
              )}
            </span>
            <span className="ui-actions">
              <button
                className="ui-btn primary"
                onClick={() => {
                  setLinking(one);
                }}
                type="button"
              >
                {ht(language, "sr_link")}
              </button>
              <button
                className="ui-btn"
                onClick={() => {
                  setRefusing(one);
                }}
                type="button"
              >
                {ht(language, "sr_refuse")}
              </button>
            </span>
          </li>
        ))}
      </ul>
      {linking !== null && (
        <LinkRequestDialog
          api={api}
          employees={employees.filter((person) => person.state !== "LEFT")}
          isOwner={choices?.is_owner === true}
          language={language}
          onClose={() => {
            setLinking(null);
          }}
          onSaved={(text) => {
            setLinking(null);
            onDone(text);
          }}
          propertyId={propertyId}
          request={linking}
        />
      )}
      {refusing !== null && (
        <ReasonDialog
          language={language}
          onClose={() => {
            setRefusing(null);
          }}
          onSave={(reason) =>
            api
              .decideStaffRequest(propertyId, refusing.request_id, {
                decision: "REFUSED",
                reason,
              })
              .then(() => ht(language, "sr_refused", refusing.given_name))
          }
          onSaved={(text) => {
            setRefusing(null);
            onDone(text);
          }}
          submitLabel={ht(language, "sr_refuse")}
          title={ht(language, "sr_refuse_t", refusing.given_name)}
        />
      )}
    </section>
  );
}

function LinkRequestDialog({
  language,
  propertyId,
  api,
  request,
  employees,
  isOwner,
  onClose,
  onSaved,
}: {
  language: Language;
  propertyId: string;
  api: HrApi;
  request: StaffRequest;
  employees: Employee[];
  isOwner: boolean;
  onClose: () => void;
  onSaved: (text: string) => void;
}) {
  const [employee, setEmployee] = useState(employees[0]?.employee_id ?? "");
  const [roles, setRoles] = useState<ReportRole[]>([]);
  const [error, setError] = useState<string | null>(null);
  const { busy, failure, run } = useHrBusy(language);
  const chosen =
    employees.find((person) => person.employee_id === employee) ?? null;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (chosen === null || roles.length === 0) {
      setError(ht(language, "sr_roles"));
      return;
    }
    run(
      () =>
        api.decideStaffRequest(propertyId, request.request_id, {
          decision: "LINKED",
          employee_id: chosen.employee_id,
          roles,
        }),
      () => {
        onSaved(ht(language, "e_tg_linked_to", nameOf(language, chosen)));
      },
    );
  };
  return (
    <Dialog
      busy={busy}
      closeLabel={ht(language, "cancel")}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={ht(language, "sr_link")}
      title={ht(language, "sr_link_t", request.given_name)}
    >
      <Field
        id="hr-sr-emp"
        label={ht(language, "e_title")}
        help={ht(language, "sr_not_listed")}
      >
        <select
          id="hr-sr-emp"
          onChange={(event) => {
            setEmployee(event.target.value);
          }}
          value={employee}
        >
          {employees.map((person) => (
            <option key={person.employee_id} value={person.employee_id}>
              {nameOf(language, person)} · {person.employee_code}
            </option>
          ))}
        </select>
      </Field>
      <fieldset className="ui-field">
        <legend>{ht(language, "e_tg_role")}</legend>
        {ROLES.filter((role) => role !== "AUTHORIZER" || isOwner).map(
          (role) => (
            <label className="ui-chk" key={role}>
              <input
                checked={roles.includes(role)}
                onChange={(event) => {
                  setRoles((now) =>
                    event.target.checked
                      ? [...now, role]
                      : now.filter((one) => one !== role),
                  );
                }}
                type="checkbox"
              />
              {codeText(language, "rr_", role)}
            </label>
          ),
        )}
        {!isOwner && (
          <p className="ui-muted ui-small">{ht(language, "e_tg_owner_only")}</p>
        )}
      </fieldset>
      <Failure text={error ?? failure} />
    </Dialog>
  );
}

// HR design 4: the form, the reason window and the probation date moved to their own files;
// the other HR screens and the tests still find them here.
export { AddEmployeeDialog } from "./AddEmployeeDialog";
export { monthsAfter, ReasonDialog } from "./employeeFields";
