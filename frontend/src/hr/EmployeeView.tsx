// HRIS phase 6: one employee's page (Details, Pay details, Employment history, Documents,
// Telegram links and the Employee card). Split out of EmployeesPage.tsx (HR design 4). HR design 4
// (DL-360, picture approved 04/12/2026): a profile head with the initials and 6 tabs (Overview,
// Job and pay, Attendance, Loans and payslips, Documents, History). The page only reads; every
// change still goes through the same windows and the server checks every right again.

import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useRead } from "../ledger/LedgerPage";
import { dayText, momentText, todayInPhnomPenh } from "../shell/format";
import { Icon } from "../shell/icons";
import { openPageInAddress } from "../shell/useHashPage";
import {
  Chip,
  type SubTab,
  type Tone,
  SubTabPanel,
  SubTabs,
  useSubTab,
} from "../shell/ui";
import type { Language } from "../signInText";
import {
  addDays,
  Done,
  Initials,
  money,
  monthStart,
  nameOf,
  previousMonth,
  shiftText,
  Waiting,
} from "./common";
import {
  type AttendanceMonth,
  type Body,
  type Contract,
  type EmployeeCard,
  type EmployeeDetail,
  type HrApi,
  type HrChoices,
  type LoanList,
  type LoanState,
  type MonthLine,
  type NewCardCode,
  type PayrollDetail,
  type PayrollPerson,
} from "./hrClient";
import { countryName } from "./countries";
import { PrintCardDialog } from "./StaffCardPrint";
import { codeText, type HrTextKey, ht } from "./text";
import { monthLabel } from "../ledger/text";
import { PageHeader } from "../shell/layouts";
import {
  DetailsDialog,
  JobDialog,
  PayDialog,
  IdentityDialog,
  LeaveDialog,
  ContractDialog,
  FileDialog,
} from "./employeeDialogs";
import { weekdayName, stateChip, ReasonDialog } from "./employeeFields";

/* ---------- One employee ---------- */

/** HR design 4 (DL-360): the 6 tabs of an employee's page, kept in the address ("?tab="). */
const TABS = ["overview", "job", "att", "loans", "docs", "hist"] as const;
type TabId = (typeof TABS)[number];

type Opened =
  | null
  | "details"
  | "job"
  | "pay"
  | "identity"
  | "leave"
  | "contract"
  | "file"
  | "card"
  | { unlink: string }
  | { remove: string };

export function EmployeeView({
  language,
  propertyId,
  api,
  employeeId,
  capabilities,
  choices,
}: {
  language: Language;
  propertyId: string;
  api: HrApi;
  employeeId: string;
  capabilities: ReadonlySet<string> | null;
  choices: HrChoices | null;
}) {
  const read = useCallback(
    () => api.employee(propertyId, employeeId),
    [api, propertyId, employeeId],
  );
  const answer = useRead<EmployeeDetail>(true, read);
  const readCard = useCallback(
    () => api.card(propertyId, employeeId),
    [api, propertyId, employeeId],
  );
  const card = useRead<EmployeeCard>(true, readCard);
  const [opened, setOpened] = useState<Opened>(null);
  const [done, setDone] = useState<string | null>(null);
  // DL-284: the new card code and its QR, kept only in this page's memory while it is open.
  const [newCode, setNewCode] = useState<NewCardCode | null>(null);
  const [printing, setPrinting] = useState(false);
  const [tab, setTab] = useSubTab<TabId>(TABS, "overview");
  // On a phone the tab row slides sideways: the open tab is brought into view, as the shell
  // does with its page tabs.
  const profile = useRef<HTMLElement>(null);
  const loaded = answer.data !== null;
  useEffect(() => {
    const row = profile.current?.querySelector<HTMLElement>('[role="tablist"]');
    const open = row?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (
      row === null ||
      row === undefined ||
      open === null ||
      open === undefined
    )
      return;
    if (row.scrollWidth <= row.clientWidth) return;
    const at =
      open.getBoundingClientRect().left -
      row.getBoundingClientRect().left +
      row.scrollLeft;
    row.scrollLeft = Math.max(0, at - (row.clientWidth - open.offsetWidth) / 2);
  }, [tab, loaded]);
  const may = (right: string) =>
    capabilities === null || capabilities.has(right);
  const canManage = choices?.can_manage ?? may("hr.employees.manage");
  const canPay = choices?.can_change_salaries ?? may("hr.salaries.manage");
  const back = (
    <button
      className="ui-crumb"
      onClick={() => {
        openPageInAddress("employees");
      }}
      type="button"
    >
      <Icon name="back" small />
      {ht(language, "e_back")}
    </button>
  );
  const person = answer.data;
  if (person === null) {
    return (
      <>
        {back}
        <Waiting
          failed={answer.failed}
          language={language}
          onRetry={answer.reload}
        />
      </>
    );
  }
  const name = nameOf(language, person);
  const working = person.state !== "LEFT";
  const saved = (text: string) => (value?: EmployeeDetail) => {
    setOpened(null);
    setDone(
      text.replace(
        "{name}",
        value === undefined ? name : nameOf(language, value),
      ),
    );
    answer.reload();
  };
  const step = (body: Body) => api.employeeStep(propertyId, person, body);
  const first = card.data?.cards.length === 0;
  const contact = person.emergency_contact ?? null;
  const contract = person.contract ?? null;
  const missing = <Chip tone="warn">{ht(language, "e_missing")}</Chip>;
  const job =
    person.job_title === null ? "" : nameOf(language, person.job_title);
  // HR design 4 (DL-360): the tabs the person may see. Attendance needs the Attendance right;
  // Loans and payslips needs See salaries. A tab in the address that is not shown opens Overview.
  const canAttendance = may("hr.attendance.read");
  const canMoney = person.can_see_salaries;
  const today = choices?.today ?? todayInPhnomPenh();
  const soon = addDays(today, 30);
  const expired = person.documents.filter(
    (doc) => doc.expires_on !== null && doc.expires_on < today,
  ).length;
  const expiring = person.documents.filter(
    (doc) =>
      doc.expires_on !== null &&
      doc.expires_on >= today &&
      doc.expires_on <= soon,
  ).length;
  const docsNote =
    expired > 0
      ? ht(language, "e_expired", expired)
      : expiring > 0
        ? ht(language, expiring === 1 ? "e_expiring_1" : "e_expiring", expiring)
        : null;
  const tabs: SubTab[] = [
    { id: "overview", label: ht(language, "e_tab_overview") },
    { id: "job", label: ht(language, "e_tab_job") },
    ...(canAttendance ? [{ id: "att", label: ht(language, "e_tab_att") }] : []),
    ...(canMoney ? [{ id: "loans", label: ht(language, "e_tab_loans") }] : []),
    docsNote === null
      ? { id: "docs", label: ht(language, "e_tab_docs") }
      : { id: "docs", label: ht(language, "e_tab_docs"), note: docsNote },
    { id: "hist", label: ht(language, "e_tab_hist") },
  ];
  const shown: TabId = tabs.some((one) => one.id === tab) ? tab : "overview";
  const showTab = (id: TabId) => {
    setTab(id);
    const hash = window.location.hash;
    const at = hash.indexOf("?");
    const base = at < 0 ? hash : hash.slice(0, at);
    if (!base.startsWith("#")) return;
    window.history.replaceState(window.history.state, "", `${base}?tab=${id}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  };
  const otherName = language === "km" ? person.name_en : person.name_km;
  const contractButton = canManage && working && (
    <button
      className="ui-btn link hr-kv-act"
      onClick={() => {
        setOpened("contract");
      }}
      type="button"
    >
      {ht(language, contract === null ? "e_add_contract" : "e_new_contract")}
    </button>
  );
  return (
    <>
      {back}
      {/* HR design 4 (DL-360, picture approved 04/12/2026): a profile head with the initials,
          both names, the state, the key facts and the two buttons, and the 6 tabs under it. */}
      <section aria-label={name} className="ui-card hr-profile" ref={profile}>
        <div className="hr-profile-top">
          <Initials big person={person} />
          <PageHeader
            actions={
              canManage &&
              working && (
                <>
                  <button
                    className="ui-btn"
                    onClick={() => {
                      setOpened("job");
                    }}
                    type="button"
                  >
                    {ht(language, "e_change")}
                  </button>
                  {person.left_on === null && (
                    // HR design (DL-359, mock-up OK 04/12/2026): ending a job is red (UI-007).
                    <button
                      className="ui-btn danger"
                      onClick={() => {
                        setOpened("leave");
                      }}
                      type="button"
                    >
                      {ht(language, "e_set_end")}
                    </button>
                  )}
                </>
              )
            }
            badge={
              <>
                {otherName !== "" && (
                  <span
                    className="hr-profile-other"
                    lang={language === "km" ? "en" : "km"}
                  >
                    {otherName}
                  </span>
                )}
                {stateChip(language, person)}
              </>
            }
            summary={
              <>
                <span>
                  <b className="ui-num">{person.employee_code}</b>
                  {job !== "" && ` · ${job}`}
                </span>
                {person.state !== "STARTS_LATER" && (
                  <span className="ui-num">
                    {ht(language, "e_started", dayText(person.hired_on))}
                  </span>
                )}
                {person.phone !== null && person.phone.trim() !== "" && (
                  <span className="ui-num">{person.phone}</span>
                )}
                {person.telegram.length > 0 && (
                  <span>{ht(language, "e_tg_linked")}</span>
                )}
              </>
            }
            title={name}
          />
        </div>
        <SubTabs
          current={shown}
          idPrefix="hr-et"
          label={ht(language, "e_tabs")}
          onChange={(id) => {
            setTab(id as TabId);
          }}
          tabs={tabs}
        />
      </section>
      <Done text={done} />
      {newCode !== null && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{ht(language, "c_new_code", newCode.code)}</p>
          <button
            className="ui-btn primary"
            onClick={() => {
              setPrinting(true);
            }}
            type="button"
          >
            {ht(language, "c_print")}
          </button>
        </div>
      )}
      {newCode !== null && printing && (
        <PrintCardDialog
          card={newCode}
          language={language}
          onClose={() => {
            setPrinting(false);
          }}
          person={person}
        />
      )}
      {shown === "overview" && (
        <SubTabPanel id="overview" idPrefix="hr-et">
          <div className="ui-split">
            <div className="ui-stack">
              <section aria-labelledby="hr-ed-det" className="ui-card">
                <div className="ui-chead">
                  <h2 id="hr-ed-det">{ht(language, "e_details")}</h2>
                  {canManage && (
                    <button
                      className="ui-btn link"
                      onClick={() => {
                        setOpened("details");
                      }}
                      type="button"
                    >
                      {ht(language, "e_edit")}
                    </button>
                  )}
                </div>
                <dl className="ui-kv">
                  <dt>{ht(language, "e_name_en")}</dt>
                  <dd>{person.name_en}</dd>
                  <dt>{ht(language, "e_name_km")}</dt>
                  <dd lang="km">{person.name_km}</dd>
                  {/* DL-356: the new items; staff added before 04/12/2026 show "Missing". */}
                  <dt>{ht(language, "e_sex")}</dt>
                  <dd>
                    {person.sex === undefined || person.sex === null
                      ? missing
                      : codeText(language, "sex_", person.sex)}
                  </dd>
                  <dt>{ht(language, "e_nationality")}</dt>
                  <dd>
                    {person.nationality === undefined ||
                    person.nationality === null
                      ? missing
                      : countryName(language, person.nationality)}
                  </dd>
                  <dt>{ht(language, "e_phone")}</dt>
                  <dd>{orDash(person.phone)}</dd>
                  <dt>{ht(language, "e_ec")}</dt>
                  <dd>
                    {contact === null
                      ? missing
                      : `${contact.name} (${codeText(language, "rel_", contact.relation)}) · ${contact.phone}`}
                  </dd>
                  <dt>{ht(language, "e_job")}</dt>
                  <dd>{job}</dd>
                  <dt>{ht(language, "e_shift")}</dt>
                  <dd>{shiftText(language, person.shift_code)}</dd>
                  <dt>{ht(language, "e_dayoff")}</dt>
                  <dd>{weekdayName(language, person.usual_day_off)}</dd>
                  <dt>{ht(language, "e_start")}</dt>
                  <dd className="ui-num">{dayText(person.hired_on)}</dd>
                  <dt>{ht(language, "e_contract")}</dt>
                  <dd>
                    {contract === null
                      ? missing
                      : contractText(language, contract)}
                    {contractButton}
                  </dd>
                  {contract !== null && (
                    <>
                      <dt>{ht(language, "e_probation_row")}</dt>
                      <dd className="ui-num">
                        {probationText(
                          language,
                          contract,
                          choices?.today ?? "",
                        )}
                      </dd>
                    </>
                  )}
                  {person.left_on !== null && (
                    <>
                      <dt>{ht(language, "e_end")}</dt>
                      <dd className="ui-num">{dayText(person.left_on)}</dd>
                    </>
                  )}
                  <dt>{ht(language, "e_signin")}</dt>
                  <dd>
                    {person.user === null
                      ? ht(language, "e_no_signin")
                      : (person.user.display_name ?? person.user.username)}
                  </dd>
                </dl>
              </section>
            </div>
            <div className="ui-stack">
              {canAttendance && (
                <MonthCard
                  api={api}
                  language={language}
                  onOpen={() => {
                    showTab("att");
                  }}
                  person={person}
                  propertyId={propertyId}
                />
              )}
              <TelegramCard
                canManage={canManage}
                language={language}
                onUnlink={(linkId) => {
                  setOpened({ unlink: linkId });
                }}
                person={person}
              />
              <CardBox
                card={card}
                language={language}
                onReplace={() => {
                  setOpened("card");
                }}
              />
            </div>
          </div>
        </SubTabPanel>
      )}
      {shown === "job" && (
        <SubTabPanel id="job" idPrefix="hr-et">
          <div className="ui-split">
            <div className="ui-stack">
              <PayCard
                canChange={canPay && working}
                language={language}
                onOpen={(which) => {
                  setOpened(which);
                }}
                person={person}
              />
            </div>
            <div className="ui-stack">
              <ContractsCard
                action={contractButton}
                language={language}
                person={person}
              />
            </div>
          </div>
        </SubTabPanel>
      )}
      {shown === "att" && (
        <SubTabPanel id="att" idPrefix="hr-et">
          <AttendanceTab
            api={api}
            language={language}
            person={person}
            propertyId={propertyId}
          />
        </SubTabPanel>
      )}
      {shown === "loans" && (
        <SubTabPanel id="loans" idPrefix="hr-et">
          <LoansTab
            api={api}
            language={language}
            person={person}
            propertyId={propertyId}
          />
        </SubTabPanel>
      )}
      {shown === "docs" && (
        <SubTabPanel id="docs" idPrefix="hr-et">
          <DocumentsCard
            api={api}
            canManage={canManage}
            canRemoveId={canPay}
            language={language}
            onAdd={() => {
              setOpened("file");
            }}
            onRemove={(documentId) => {
              setOpened({ remove: documentId });
            }}
            person={person}
            propertyId={propertyId}
          />
        </SubTabPanel>
      )}
      {shown === "hist" && (
        <SubTabPanel id="hist" idPrefix="hr-et">
          <HistoryCard language={language} person={person} />
        </SubTabPanel>
      )}
      {opened === "details" && (
        <DetailsDialog
          choices={choices}
          language={language}
          onClose={() => {
            setOpened(null);
          }}
          onSave={step}
          onSaved={saved(ht(language, "e_saved", "{name}"))}
          person={person}
        />
      )}
      {opened === "job" && choices !== null && (
        <JobDialog
          choices={choices}
          language={language}
          onClose={() => {
            setOpened(null);
          }}
          onSave={step}
          onSaved={saved(ht(language, "e_changed", "{name}"))}
          person={person}
        />
      )}
      {opened === "pay" && choices !== null && (
        <PayDialog
          language={language}
          onClose={() => {
            setOpened(null);
          }}
          onSave={step}
          onSaved={saved(ht(language, "e_changed", "{name}"))}
          person={person}
          today={choices.today}
        />
      )}
      {opened === "identity" && (
        <IdentityDialog
          language={language}
          onClose={() => {
            setOpened(null);
          }}
          onSave={step}
          onSaved={saved(ht(language, "e_saved", "{name}"))}
          person={person}
        />
      )}
      {opened === "leave" && (
        <LeaveDialog
          language={language}
          onClose={() => {
            setOpened(null);
          }}
          onSave={step}
          onSaved={(value, day) => {
            saved(ht(language, "e_leaves_on", "{name}", dayText(day)))(value);
          }}
          person={person}
          today={choices?.today ?? person.hired_on}
        />
      )}
      {opened === "contract" && (
        <ContractDialog
          language={language}
          onClose={() => {
            setOpened(null);
          }}
          onSave={step}
          onSaved={saved(ht(language, "e_saved", "{name}"))}
          person={person}
          today={choices?.today ?? person.hired_on}
        />
      )}
      {opened === "file" && (
        <FileDialog
          api={api}
          language={language}
          onClose={() => {
            setOpened(null);
          }}
          onSaved={(value, title) => {
            saved(ht(language, "e_added_thing", title))(value);
          }}
          person={person}
          propertyId={propertyId}
        />
      )}
      {opened === "card" && (
        // HR design fix 3 (DL-359): the window has the button's name, Create card for the first
        // card (no reason needed) and Replace card after it.
        <ReasonDialog
          language={language}
          note={ht(language, first ? "c_make_note" : "c_replace_note")}
          onClose={() => {
            setOpened(null);
          }}
          onSave={(reason) =>
            api
              .newCard(propertyId, person.employee_id, reason ?? "")
              .then((made) => {
                setNewCode(made);
                return ht(language, "e_saved", ht(language, "c_title"));
              })
          }
          onSaved={(text) => {
            setOpened(null);
            setDone(text);
            card.reload();
            // DL-284: the print window opens at once, while the one-time code is on screen.
            setPrinting(true);
          }}
          optional={first}
          submitLabel={ht(language, first ? "c_make" : "c_replace")}
          title={ht(language, first ? "c_make_t" : "c_replace_t", name)}
        />
      )}
      {opened !== null && typeof opened === "object" && "unlink" in opened && (
        <ReasonDialog
          language={language}
          onClose={() => {
            setOpened(null);
          }}
          onSave={(reason) =>
            step({
              step: "TELEGRAM_UNLINK",
              link_id: opened.unlink,
              reason,
            }).then(() => ht(language, "e_tg_unlinked", name))
          }
          onSaved={(text) => {
            setOpened(null);
            setDone(text);
            answer.reload();
          }}
          submitLabel={ht(language, "e_tg_unlink")}
          title={ht(language, "e_tg_unlink")}
        />
      )}
      {opened !== null && typeof opened === "object" && "remove" in opened && (
        <ReasonDialog
          language={language}
          onClose={() => {
            setOpened(null);
          }}
          onSave={(reason) =>
            step({
              step: "DOCUMENT_REMOVE",
              document_id: opened.remove,
              reason,
            }).then(() =>
              ht(
                language,
                "e_doc_removed",
                person.documents.find(
                  (one) => one.document_id === opened.remove,
                )?.title ?? "",
              ),
            )
          }
          onSaved={(text) => {
            setOpened(null);
            setDone(text);
            answer.reload();
          }}
          submitLabel={ht(language, "e_doc_remove")}
          title={ht(language, "e_doc_remove")}
        />
      )}
    </>
  );
}

/** "Fixed end date (FDC) · ends 03/01/2028" (DL-356). */
function contractText(language: Language, contract: Contract): string {
  const type = codeText(language, "ct_", contract.contract_type);
  return contract.ends_on === null
    ? type
    : `${type} · ${ht(language, "e_contract_ends", dayText(contract.ends_on))}`;
}

function probationText(
  language: Language,
  contract: Contract,
  today: string,
): string {
  const until = contract.probation_ends_on;
  if (until === null) return ht(language, "e_probation_none");
  return ht(
    language,
    today !== "" && until < today ? "e_probation_ended" : "e_probation_until",
    dayText(until),
  );
}

/** An empty value shows a dash (Staff review fix 8). */
function orDash(value: string | null | undefined): string {
  return value === null || value === undefined || value.trim() === ""
    ? "—"
    : value;
}

function PayCard({
  language,
  person,
  canChange,
  onOpen,
}: {
  language: Language;
  person: EmployeeDetail;
  canChange: boolean;
  onOpen: (which: "pay" | "identity") => void;
}) {
  if (!person.can_see_salaries) {
    return (
      <section aria-labelledby="hr-ed-pay" className="ui-card">
        <h2 id="hr-ed-pay">{ht(language, "e_pay")}</h2>
        <p className="ui-muted">
          <Icon name="lock" small /> {ht(language, "e_pay_hidden")}
        </p>
      </section>
    );
  }
  const pay = person.pay ?? null;
  const identity = person.identity ?? null;
  return (
    <>
      <section aria-labelledby="hr-ed-pay" className="ui-card">
        <div className="ui-chead">
          <h2 id="hr-ed-pay">{ht(language, "e_pay")}</h2>
          {canChange && (
            <button
              className="ui-btn link"
              onClick={() => {
                onOpen("pay");
              }}
              type="button"
            >
              {ht(language, "e_change_pay")}
            </button>
          )}
        </div>
        {pay === null ? (
          <p className="ui-muted">{ht(language, "e_pay_none")}</p>
        ) : (
          <dl className="ui-kv">
            <dt>{ht(language, "e_salary")}</dt>
            <dd className="ui-num">
              {ht(language, "per_month", money(pay.monthly_salary_usd_cents))}
            </dd>
            <dd className="note">
              {ht(language, "e_from")} {dayText(pay.effective_date)}
            </dd>
            <dt>{ht(language, "e_method")}</dt>
            <dd>{codeText(language, "pm_", pay.payment_method)}</dd>
            {pay.payment_method === "ABA" && (
              <>
                <dt>{ht(language, "e_aba_name")}</dt>
                <dd>{orDash(pay.aba_account_name)}</dd>
                <dt>{ht(language, "e_aba_number")}</dt>
                <dd className="ui-num">{orDash(pay.aba_account_number)}</dd>
              </>
            )}
          </dl>
        )}
      </section>
      {/* Staff review fix 8: the ID details in their own card, so the labels line up. */}
      {identity !== null && (
        <section aria-labelledby="hr-ed-id" className="ui-card">
          <div className="ui-chead">
            <h2 id="hr-ed-id">{ht(language, "e_id_head")}</h2>
            {canChange && (
              <button
                className="ui-btn link"
                onClick={() => {
                  onOpen("identity");
                }}
                type="button"
              >
                {ht(language, "e_change_id")}
              </button>
            )}
          </div>
          <dl className="ui-kv">
            <dt>{ht(language, "e_id_type")}</dt>
            <dd>{codeText(language, "id_", identity.id_type)}</dd>
            <dt>{ht(language, "e_id")}</dt>
            <dd className="ui-num">{orDash(identity.id_number)}</dd>
            <dt>{ht(language, "e_birth")}</dt>
            <dd className="ui-num">
              {identity.date_of_birth === null
                ? "—"
                : dayText(identity.date_of_birth)}
            </dd>
            <dt>{ht(language, "e_birth_place")}</dt>
            <dd>{orDash(identity.place_of_birth)}</dd>
            <dt>{ht(language, "e_nssf")}</dt>
            <dd className="ui-num">{orDash(identity.nssf_number)}</dd>
            <dt>{ht(language, "e_address")}</dt>
            <dd>{orDash(identity.home_address)}</dd>
          </dl>
        </section>
      )}
    </>
  );
}
function TelegramCard({
  language,
  person,
  canManage,
  onUnlink,
}: {
  language: Language;
  person: EmployeeDetail;
  canManage: boolean;
  onUnlink: (linkId: string) => void;
}) {
  return (
    <section aria-labelledby="hr-ed-tg" className="ui-card">
      <h2 id="hr-ed-tg">{ht(language, "e_telegram")}</h2>
      {person.telegram.length === 0 ? (
        <p className="ui-muted">{ht(language, "e_tg_none")}</p>
      ) : (
        // HR design fix 5 (DL-359): one link a line, so the name and date have room, and
        // Remove Telegram link is a red button (the owner's rule DL-306).
        <ul className="ui-ulist hr-links">
          {person.telegram.map((link) => (
            <li key={link.link_id}>
              <span>
                {codeText(language, "rr_", link.report_role)}
                <span className="ui-sub2 ui-num">
                  {link.telegram_user_id} ·{" "}
                  {ht(language, "e_tg_since", momentText(link.linked_at))}
                </span>
              </span>
              {canManage && (
                <button
                  className="ui-btn danger"
                  onClick={() => {
                    onUnlink(link.link_id);
                  }}
                  type="button"
                >
                  {ht(language, "e_tg_unlink")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function HistoryCard({
  language,
  person,
}: {
  language: Language;
  person: EmployeeDetail;
}) {
  const lines = useMemo(() => {
    const rows: {
      key: string;
      day: string;
      what: string;
      detail: string;
      why: string;
      by: string;
    }[] = person.history.map((line) => ({
      key: line.event_id,
      day: line.effective_date,
      what: codeText(language, "ev_", line.event_type),
      detail:
        line.event_type === "LEFT"
          ? line.leave_type === undefined || line.leave_type === null
            ? ""
            : codeText(language, "lt_", line.leave_type)
          : [
              language === "km" && line.job_title_km !== null
                ? line.job_title_km
                : (line.job_title_en ?? ""),
              shiftText(language, line.shift_code),
            ]
              .filter(Boolean)
              .join(" · "),
      // DL-356: with no note the server keeps the leaving type as the reason; it is said once.
      why:
        line.leave_type !== undefined &&
        line.leave_type !== null &&
        line.reason === codeText("en", "lt_", line.leave_type)
          ? ""
          : (line.reason ?? ""),
      by: ht(language, "by", line.by ?? "", momentText(line.at)),
    }));
    for (const one of person.contracts ?? []) {
      rows.push({
        key: one.contract_id,
        day: one.starts_on,
        what: ht(language, "e_contract"),
        detail: contractText(language, one),
        why: one.reason,
        by: ht(language, "by", one.by ?? "", momentText(one.at)),
      });
    }
    for (const pay of person.pay_history ?? []) {
      rows.push({
        key: pay.pay_term_id,
        day: pay.effective_date,
        what: ht(language, "ev_PAY"),
        detail: `${money(pay.monthly_salary_usd_cents)} · ${codeText(language, "pm_", pay.payment_method)}`,
        why: pay.reason ?? "",
        by: ht(language, "by", pay.by ?? "", momentText(pay.at)),
      });
    }
    return rows.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  }, [language, person]);
  return (
    <section aria-labelledby="hr-ed-hist" className="ui-card">
      <h2 id="hr-ed-hist">{ht(language, "e_history")}</h2>
      <ul className="ui-timeline">
        {lines.map((line) => (
          <li key={line.key}>
            {/* Staff review fix 1: one block beside the dot, so the lines never squeeze
                into the dot's narrow column. */}
            <div>
              <strong>
                <span className="ui-num">{dayText(line.day)}</span> ·{" "}
                {line.what}
              </strong>
              {line.detail !== "" && (
                <span className="ui-sub2">{line.detail}</span>
              )}
              {line.why !== "" && <span className="ui-sub2">{line.why}</span>}
              <span className="ui-sub2 ui-muted">{line.by}</span>
            </div>
          </li>
        ))}
      </ul>
      <p className="ui-muted ui-small">{ht(language, "e_history_note")}</p>
    </section>
  );
}

function DocumentsCard({
  language,
  propertyId,
  api,
  person,
  canManage,
  canRemoveId,
  onAdd,
  onRemove,
}: {
  language: Language;
  propertyId: string;
  api: HrApi;
  person: EmployeeDetail;
  canManage: boolean;
  canRemoveId: boolean;
  onAdd: () => void;
  onRemove: (documentId: string) => void;
}) {
  return (
    <section aria-labelledby="hr-ed-docs" className="ui-card">
      <div className="ui-chead">
        <h2 id="hr-ed-docs">{ht(language, "e_docs")}</h2>
        {canManage && (
          <button className="ui-btn" onClick={onAdd} type="button">
            <Icon name="upload" small />
            {ht(language, "e_add_file")}
          </button>
        )}
      </div>
      {person.documents.length === 0 ? (
        <p className="ui-muted">{ht(language, "e_doc_none")}</p>
      ) : (
        <ul className="ui-ulist">
          {person.documents.map((doc) => (
            <li key={doc.document_id}>
              <span>
                {doc.title}
                <span className="ui-sub2">
                  {codeText(language, "dk_", doc.kind)} · {doc.original_name}
                  {doc.expires_on !== null &&
                    ` · ${ht(language, "e_doc_expires")} ${dayText(doc.expires_on)}`}
                </span>
              </span>
              <span className="ui-actions">
                <a
                  className="ui-btn link"
                  href={api.documentUrl(propertyId, doc.document_id)}
                  rel="noopener"
                  target="_blank"
                >
                  {ht(language, "e_doc_open")}
                </a>
                {canManage && (doc.kind !== "ID_CARD" || canRemoveId) && (
                  <button
                    className="ui-btn link"
                    onClick={() => {
                      onRemove(doc.document_id);
                    }}
                    type="button"
                  >
                    {ht(language, "e_doc_remove")}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="ui-muted ui-small">{ht(language, "e_docs_note")}</p>
    </section>
  );
}

function CardBox({
  language,
  card,
  onReplace,
}: {
  language: Language;
  card: { data: EmployeeCard | null; failed: boolean; reload: () => void };
  onReplace: () => void;
}) {
  const data = card.data;
  return (
    <section aria-labelledby="hr-ed-card" className="ui-card">
      <h2 id="hr-ed-card">{ht(language, "c_title")}</h2>
      {data === null ? (
        <Waiting
          failed={card.failed}
          language={language}
          onRetry={card.reload}
        />
      ) : (
        <>
          {data.cards.length === 0 ? (
            <p className="ui-muted">{ht(language, "c_none")}</p>
          ) : (
            <ul className="ui-ulist">
              {data.cards.map((one, index) => (
                <li key={one.number}>
                  <span>
                    {ht(language, "c_card", one.number, dayText(one.since))}
                    {index > 0 && <span className="ui-sub2">{one.reason}</span>}
                  </span>
                  {index === 0 && data.works ? (
                    <Chip tone="ok">{ht(language, "c_works")}</Chip>
                  ) : (
                    <Chip tone="neutral">{ht(language, "c_stopped")}</Chip>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!data.works && data.left_on !== null && (
            <p className="ui-muted">
              {ht(language, "c_stopped_left", dayText(data.left_on))}
            </p>
          )}
          {data.can_replace && data.works && (
            <button className="ui-btn" onClick={onReplace} type="button">
              {ht(language, data.cards.length === 0 ? "c_make" : "c_replace")}
            </button>
          )}
          <p className="ui-muted ui-small">{ht(language, "c_note")}</p>
        </>
      )}
    </section>
  );
}

/* ---------- HR design 4 (DL-360): the new tab parts ---------- */

const LOAN_TONE: Record<LoanState, Tone> = {
  WAITING: "warn",
  APPROVED: "info",
  PAID_OUT: "ok",
  REPAID: "neutral",
  REFUSED: "neutral",
};

/** The person's line in a month's attendance, or null when the month has none for them. */
function lineOf(
  month: AttendanceMonth | null,
  person: EmployeeDetail,
): MonthLine | null {
  return (
    month?.people.find((line) => line.employee_id === person.employee_id) ??
    null
  );
}

/** The tiles of one month: a number on top, its name under it. */
function MonthTiles({
  language,
  line,
  full,
}: {
  language: Language;
  line: MonthLine;
  full: boolean;
}) {
  const leave = line.leave_annual + line.leave_sick + line.leave_unpaid;
  const tiles: { key: HrTextKey; value: number; tone: string }[] = [
    { key: "e_worked", value: line.days_worked, tone: "ok" },
    {
      key: "e_times_late",
      value: line.times_late,
      tone: line.times_late > 0 ? "warn" : "",
    },
    {
      key: "e_absent",
      value: line.days_absent,
      tone: line.days_absent > 0 ? "err" : "",
    },
    ...(full
      ? [
          { key: "e_on_leave" as const, value: leave, tone: "" },
          {
            key: "e_no_out" as const,
            value: line.no_check_out,
            tone: line.no_check_out > 0 ? "warn" : "",
          },
          { key: "e_ot" as const, value: line.overtime_hours, tone: "" },
        ]
      : []),
  ];
  return (
    <dl className="hr-ov-tiles">
      {tiles.map((tile) => (
        <div className={`hr-ov-tile ${tile.tone}`} key={tile.key}>
          <dt>{ht(language, tile.key)}</dt>
          <dd className="ui-num">{tile.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Overview: this month's days worked, times late and days absent, and a way to the tab. */
function MonthCard({
  language,
  propertyId,
  api,
  person,
  onOpen,
}: {
  language: Language;
  propertyId: string;
  api: HrApi;
  person: EmployeeDetail;
  onOpen: () => void;
}) {
  const read = useCallback(
    () => api.month(propertyId, null),
    [api, propertyId],
  );
  const month = useRead<AttendanceMonth>(true, read);
  const line = lineOf(month.data, person);
  return (
    <section aria-labelledby="hr-ed-month" className="ui-card">
      <div className="ui-chead">
        <h2 id="hr-ed-month">{ht(language, "e_month_t")}</h2>
        <button className="ui-btn link" onClick={onOpen} type="button">
          {ht(language, "e_att_link")}
        </button>
      </div>
      {month.data === null ? (
        <Waiting
          failed={month.failed}
          language={language}
          onRetry={month.reload}
        />
      ) : line === null ? (
        <p className="ui-muted">
          {ht(
            language,
            "e_att_none",
            monthLabel(language, monthStart(month.data.month)),
          )}
        </p>
      ) : (
        <MonthTiles full={false} language={language} line={line} />
      )}
    </section>
  );
}

/** Attendance: this month and last month, with a link to the Attendance page. */
function AttendanceTab({
  language,
  propertyId,
  api,
  person,
}: {
  language: Language;
  propertyId: string;
  api: HrApi;
  person: EmployeeDetail;
}) {
  const readNow = useCallback(
    () => api.month(propertyId, null),
    [api, propertyId],
  );
  const now = useRead<AttendanceMonth>(true, readNow);
  const before =
    now.data === null ? null : previousMonth(monthStart(now.data.month));
  const readBefore = useMemo(
    () => (before === null ? null : () => api.month(propertyId, before)),
    [api, propertyId, before],
  );
  const earlier = useRead<AttendanceMonth>(before !== null, readBefore);
  const months = [now, earlier];
  return (
    <section aria-labelledby="hr-ed-att" className="ui-card">
      <div className="ui-chead">
        <h2 id="hr-ed-att">{ht(language, "e_tab_att")}</h2>
        <a className="ui-btn" href="#/attendance?show=month">
          {ht(language, "e_att_open")}
        </a>
      </div>
      {months.map((month, index) => {
        if (month.data === null)
          return index === 1 && before === null ? null : (
            <Waiting
              failed={month.failed}
              key={index}
              language={language}
              onRetry={month.reload}
            />
          );
        const label = monthLabel(language, monthStart(month.data.month));
        const line = lineOf(month.data, person);
        return (
          <div className="hr-att-month" key={index}>
            <h3>{label}</h3>
            {line === null ? (
              <p className="ui-muted">{ht(language, "e_att_none", label)}</p>
            ) : (
              <MonthTiles full language={language} line={line} />
            )}
          </div>
        );
      })}
    </section>
  );
}

interface PayslipRow {
  run: PayrollDetail;
  line: PayrollPerson;
}

/** Loans and payslips: the person's salary loans and their last 3 approved payrolls. */
function LoansTab({
  language,
  propertyId,
  api,
  person,
}: {
  language: Language;
  propertyId: string;
  api: HrApi;
  person: EmployeeDetail;
}) {
  const readLoans = useCallback(() => api.loans(propertyId), [api, propertyId]);
  const loans = useRead<LoanList>(true, readLoans);
  const readSlips = useCallback(async (): Promise<PayslipRow[]> => {
    const list = await api.payrolls(propertyId);
    const runs = list.runs
      .filter((run) => run.state === "APPROVED")
      .sort((a, b) =>
        a.salary_month === b.salary_month
          ? b.run_number.localeCompare(a.run_number)
          : b.salary_month.localeCompare(a.salary_month),
      )
      .slice(0, 3);
    const details = await Promise.all(
      runs.map((run) => api.payroll(propertyId, run.run_id)),
    );
    return details.flatMap((run) => {
      const line = run.people.find(
        (one) => one.employee_id === person.employee_id,
      );
      return line === undefined ? [] : [{ run, line }];
    });
  }, [api, propertyId, person.employee_id]);
  const slips = useRead<PayslipRow[]>(true, readSlips);
  const own = (loans.data?.loans ?? []).filter(
    (loan) => loan.employee_id === person.employee_id,
  );
  return (
    <div className="ui-split">
      <section aria-labelledby="hr-ed-loans" className="ui-card">
        <div className="ui-chead">
          <h2 id="hr-ed-loans">{ht(language, "l_title")}</h2>
          <a className="ui-btn link" href="#/loans">
            {ht(language, "e_open_loans")}
          </a>
        </div>
        {loans.data === null ? (
          <Waiting
            failed={loans.failed}
            language={language}
            onRetry={loans.reload}
          />
        ) : own.length === 0 ? (
          <p className="ui-muted">{ht(language, "e_loans_none")}</p>
        ) : (
          <ul className="ui-ulist hr-links">
            {own.map((loan) => (
              <li key={loan.loan_id}>
                <span>
                  <span className="ui-num">
                    {loan.loan_number} · {money(loan.amount_usd_cents)}
                  </span>
                  <span className="ui-sub2 ui-num">
                    {dayText(loan.requested_on)}
                    {loan.state === "PAID_OUT" &&
                      ` · ${ht(language, "e_loan_owed", money(loan.owed_usd_cents))}`}
                  </span>
                </span>
                <Chip tone={LOAN_TONE[loan.state]}>
                  {codeText(language, "ls_", loan.state)}
                </Chip>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="hr-ed-slips" className="ui-card">
        <h2 id="hr-ed-slips">{ht(language, "e_payslips")}</h2>
        {slips.data === null ? (
          <Waiting
            failed={slips.failed}
            language={language}
            onRetry={slips.reload}
          />
        ) : slips.data.length === 0 ? (
          <p className="ui-muted">{ht(language, "e_payslips_none")}</p>
        ) : (
          <ul className="hr-ov-coming-list">
            {slips.data.map(({ run, line }) => {
              const payment = line.payslip?.payment ?? null;
              return (
                <li key={run.run_id}>
                  {/* The whole line opens that payroll (44px high, as every target). */}
                  <a
                    className="hr-ov-line"
                    href={`#/payroll/${encodeURIComponent(run.run_id)}`}
                  >
                    <span className="hr-ov-what">
                      <b>{monthLabel(language, run.salary_month)}</b>{" "}
                      <span className="hr-ov-sub ui-num">
                        {run.run_number}
                        {run.run_kind === "CORRECTION" &&
                          ` · ${ht(language, "p_correction")}`}
                        {" · "}
                        {payment === null
                          ? ht(language, "e_not_paid")
                          : ht(language, "e_paid_on", dayText(payment.paid_on))}
                      </span>
                    </span>
                    <span className="hr-slip-net ui-num">
                      {money(line.net_pay_usd_cents)}
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
        <p className="ui-muted ui-small">{ht(language, "e_payslips_note")}</p>
      </section>
    </div>
  );
}

/** Job and pay: every contract, newest first, with who added it and why. */
function ContractsCard({
  language,
  person,
  action,
}: {
  language: Language;
  person: EmployeeDetail;
  action: ReactNode;
}) {
  const contracts = [...(person.contracts ?? [])].sort((a, b) =>
    b.starts_on.localeCompare(a.starts_on),
  );
  return (
    <section aria-labelledby="hr-ed-ct" className="ui-card">
      <div className="ui-chead">
        <h2 id="hr-ed-ct">{ht(language, "e_contracts")}</h2>
        {action}
      </div>
      {contracts.length === 0 ? (
        <p className="ui-muted">{ht(language, "e_contracts_none")}</p>
      ) : (
        <ul className="ui-ulist hr-links">
          {contracts.map((one) => (
            <li key={one.contract_id}>
              <span>
                {contractText(language, one)}
                <span className="ui-sub2 ui-num">
                  {ht(language, "e_contract_from", dayText(one.starts_on))}
                  {one.reason !== "" && ` · ${one.reason}`}
                </span>
                <span className="ui-sub2 ui-muted">
                  {ht(language, "by", one.by ?? "", momentText(one.at))}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
