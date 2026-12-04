// HR design 3 (DL-355, DL-358, owner 04/12/2026): Human resources › HR overview, the first HR
// page, from the approved laptop and phone pictures. Four cards: Needs you (waiting work whose
// next step is this person's), Today (who is at work), Pay (the next pay day, the payroll steps
// and the open salary loans) and Coming up (the next 30 days). The server sends only the cards
// and lines the person may see (app.hr_overview); this page reads and links, it changes nothing.

import { useCallback, useState } from "react";

import { useRead } from "../ledger/LedgerPage";
import { monthLabel } from "../ledger/text";
import { dayText } from "../shell/format";
import { Icon, type ShellIcon } from "../shell/icons";
import { PageHead } from "../shell/pageHead";
import { Chip } from "../shell/ui";
import { openPageInAddress } from "../shell/useHashPage";
import type { Language } from "../signInText";
import {
  clockText,
  Initials,
  money,
  nameOf,
  NoProperty,
  shiftText,
  Waiting,
  weekdayOf,
} from "./common";
import { AddEmployeeDialog } from "./EmployeesPage";
import {
  type ComingItem,
  type HrApi,
  type HrChoices,
  hrApi as defaultHrApi,
  type HrOverview,
  type OverviewNeed,
  type OverviewPay,
  type TodayLine,
  type TodayState,
} from "./hrClient";
import { codeText, ht } from "./text";

export interface HrOverviewPageProps {
  language: Language;
  propertyId: string;
  active: boolean;
  api?: HrApi;
}

type RowTone = "ok" | "warn" | "err" | "info";

interface NeedRow {
  key: string;
  icon: ShellIcon;
  tone: RowTone;
  title: string;
  sub: string;
  href: string;
}

/** "04/12" from "2026-12-04". */
function shortDay(day: string | null | undefined): string {
  return day === null || day === undefined ? "" : dayText(day).slice(0, 5);
}

function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

/** "tomorrow", "today", or the short day for anything further. */
function whenText(language: Language, day: string, today: string): string {
  const days = daysBetween(today, day);
  if (days === 0) return ht(language, "ov_today_word");
  if (days === 1) return ht(language, "ov_tomorrow");
  return shortDay(day);
}

type CountKey =
  | "ov_n_loan_approve"
  | "ov_n_loan_pay"
  | "ov_n_overtime"
  | "ov_n_no_out"
  | "ov_loans_open";

/** "1 salary loan", "2 salary loans": English has a word for one; Khmer reads the same. */
function countText(language: Language, key: CountKey, count: number): string {
  return count === 1
    ? ht(language, `${key}_1` as const)
    : ht(language, key, count);
}

function weekdayText(language: Language, day: string): string {
  return codeText(language, "wd_", String(weekdayOf(day)));
}

function shiftName(language: Language, line: TodayLine): string {
  if (line.shift_code === null) return "";
  return line.shift_code === "OFFICE"
    ? ht(language, "ov_office")
    : shiftText(language, line.shift_code);
}

function jobOf(
  language: Language,
  item: { job_en?: string | null; job_km?: string | null },
): string {
  const english = item.job_en ?? "";
  const khmer = item.job_km ?? "";
  return language === "km" && khmer.trim() !== "" ? khmer : english;
}

function payrollTitle(
  language: Language,
  need: Extract<OverviewNeed, { kind: "PAYROLL" }>,
): string {
  const month =
    need.run_kind === "CORRECTION"
      ? `${monthLabel(language, need.salary_month)} (${ht(language, "ov_correction", need.run_number)})`
      : monthLabel(language, need.salary_month);
  if (need.step === "SEND") return ht(language, "ov_pay_send", month);
  if (need.step === "APPROVE") return ht(language, "ov_pay_approve", month);
  return ht(language, "ov_pay_pay", month);
}

function payrollSub(
  language: Language,
  need: Extract<OverviewNeed, { kind: "PAYROLL" }>,
  today: string,
): string {
  const payDay = ht(
    language,
    "ov_pay_day_is",
    whenText(language, need.pay_date, today),
  );
  if (need.step === "PAY") {
    return `${ht(language, "ov_paid_of", need.paid, need.people)} · ${payDay}`;
  }
  const what =
    need.state === "SENT_BACK"
      ? ht(language, "ov_s_sent_back")
      : need.state === "SENT_FOR_APPROVAL"
        ? ht(language, "ov_s_sent")
        : ht(language, "ov_s_made");
  const on = shortDay(need.last_at?.slice(0, 10));
  const done =
    need.last_by === null || need.last_by === ""
      ? ht(language, "ov_pay_on", what, on)
      : ht(language, "ov_pay_by", what, need.last_by, on);
  return `${done} · ${payDay}`;
}

/** The lines of "Needs you", in the server's order; scans and check-outs share one line. */
function needRows(
  language: Language,
  needs: OverviewNeed[],
  today: string,
): NeedRow[] {
  const rows: NeedRow[] = [];
  const attendanceTitles: string[] = [];
  const attendanceSubs: string[] = [];
  let attendanceAt = -1;
  for (const need of needs) {
    switch (need.kind) {
      case "STAFF_REQUEST":
        rows.push({
          key: need.kind,
          icon: "userplus",
          tone: "info",
          title: ht(language, "ov_n_staff", need.count),
          sub:
            need.given_name === null
              ? ""
              : ht(
                  language,
                  "ov_staff_sub",
                  need.given_name,
                  shortDay(need.at?.slice(0, 10)),
                ),
          href: "#/employees",
        });
        break;
      case "LOAN_APPROVE":
      case "LOAN_PAY_OUT": {
        const names = need.people.map(
          (person) =>
            `${nameOf(language, person)} ${money(person.amount_usd_cents)}`,
        );
        if (need.count > need.people.length)
          names.push(ht(language, "ov_more", need.count - need.people.length));
        rows.push({
          key: need.kind,
          icon: "payments",
          tone: "warn",
          title: countText(
            language,
            need.kind === "LOAN_APPROVE"
              ? "ov_n_loan_approve"
              : "ov_n_loan_pay",
            need.count,
          ),
          sub: names.join(" · "),
          href: "#/loans",
        });
        break;
      }
      case "OVERTIME": {
        const first = need.first;
        rows.push({
          key: need.kind,
          icon: "clock",
          tone: "warn",
          title: countText(language, "ov_n_overtime", need.count),
          sub:
            first?.work_date === undefined
              ? ""
              : [
                  nameOf(language, first),
                  `${weekdayText(language, first.work_date)} ${shortDay(first.work_date)}`,
                  `${clockText(first.starts_at ?? null)}–${clockText(first.ends_at ?? null)}`,
                ].join(" · "),
          href: "#/attendance?show=ot",
        });
        break;
      }
      case "SCAN_CHECK":
      case "NO_CHECK_OUT": {
        if (attendanceAt < 0) {
          attendanceAt = rows.length;
          rows.push({
            key: "ATTENDANCE",
            icon: "alert",
            tone: "err",
            title: "",
            sub: "",
            href: "#/attendance?show=day",
          });
        }
        attendanceTitles.push(
          need.kind === "SCAN_CHECK"
            ? ht(language, "ov_n_scans", need.count)
            : countText(language, "ov_n_no_out", need.count),
        );
        if (need.first !== null)
          attendanceSubs.push(
            `${nameOf(language, need.first)}, ${shortDay(need.first.day)}`,
          );
        break;
      }
      case "PAYROLL":
        rows.push({
          key: `PAYROLL:${need.run_id}`,
          icon: "list",
          tone: "ok",
          title: payrollTitle(language, need),
          sub: payrollSub(language, need, today),
          href: `#/payroll/${encodeURIComponent(need.run_id)}`,
        });
        break;
    }
  }
  const attendance = rows[attendanceAt];
  if (attendance !== undefined) {
    attendance.title = attendanceTitles.join(" · ");
    attendance.sub = attendanceSubs.join(" · ");
  }
  return rows;
}

function NeedsCard({
  language,
  answer,
  wide,
}: {
  language: Language;
  answer: HrOverview;
  wide: boolean;
}) {
  const rows = needRows(language, answer.needs, answer.today);
  const total = answer.needs.reduce((sum, need) => sum + need.count, 0);
  return (
    <section
      aria-labelledby="hr-ov-needs"
      className={`ui-card hr-ov-card hr-ov-needs${wide ? " wide" : ""}`}
    >
      <h2 className="hr-ov-h" id="hr-ov-needs">
        {ht(language, "ov_needs")}{" "}
        {total > 0 && <span className="hr-ov-cnt ui-num">{total}</span>}
      </h2>
      {rows.length === 0 ? (
        <p className="ui-tnone ok">
          <Icon name="check" small />
          {ht(language, "ov_nothing")}
        </p>
      ) : (
        <ul className="hr-ov-rows">
          {rows.map((row) => (
            <li className="hr-ov-row" key={row.key}>
              <span aria-hidden="true" className={`hr-ov-ic ${row.tone}`}>
                <Icon name={row.icon} small />
              </span>
              <span className="hr-ov-body">
                <b>{row.title}</b>
                {row.sub !== "" && <span>{row.sub}</span>}
              </span>
              <a
                aria-label={`${ht(language, "ov_open")}: ${row.title}`}
                className="ui-btn"
                href={row.href}
              >
                {ht(language, "ov_open")}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const TILES: readonly {
  key:
    | "ov_t_planned"
    | "ov_t_in"
    | "ov_t_late"
    | "ov_t_not_in"
    | "ov_t_leave"
    | "ov_t_off";
  tone: "" | "ok" | "warn" | "err";
  states: readonly TodayState[];
}[] = [
  // Everyone the sheet expects at work today: not on leave and not on a day off.
  {
    key: "ov_t_planned",
    tone: "",
    states: ["IN", "LATE", "NOT_IN", "LATER", "ABSENT"],
  },
  // Checked in counts the late ones too; Late counts them on their own.
  { key: "ov_t_in", tone: "ok", states: ["IN", "LATE"] },
  { key: "ov_t_late", tone: "warn", states: ["LATE"] },
  { key: "ov_t_not_in", tone: "err", states: ["NOT_IN"] },
  { key: "ov_t_leave", tone: "", states: ["LEAVE"] },
  { key: "ov_t_off", tone: "", states: ["DAY_OFF"] },
];

function TodayCard({
  language,
  today,
  sheet,
}: {
  language: Language;
  today: string;
  sheet: TodayLine[];
}) {
  const notIn = sheet.filter((line) => line.state === "NOT_IN");
  const planned = sheet.filter(
    (line) => line.state !== "LEAVE" && line.state !== "DAY_OFF",
  );
  return (
    <section
      aria-labelledby="hr-ov-today"
      className="ui-card hr-ov-card hr-ov-today"
    >
      <h2 className="hr-ov-h" id="hr-ov-today">
        {ht(language, "ov_today")}{" "}
        <span className="hr-ov-note">
          {weekdayText(language, today)} {shortDay(today)}
        </span>
      </h2>
      <dl className="hr-ov-tiles">
        {TILES.map((tile) => (
          <div className={`hr-ov-tile ${tile.tone}`} key={tile.key}>
            <dt>{ht(language, tile.key)}</dt>
            <dd className="ui-num">
              {sheet.filter((line) => tile.states.includes(line.state)).length}
            </dd>
          </div>
        ))}
      </dl>
      <div className="hr-ov-notin">
        {notIn.length > 0 ? (
          <>
            <h3>{ht(language, "ov_not_in_list")}</h3>
            <ul>
              {notIn.map((line) => (
                <li key={line.employee_id}>
                  {/* The whole line opens the person's page (44px high, as every target). */}
                  <a
                    className="hr-ov-line"
                    href={`#/employees/${encodeURIComponent(line.employee_id)}`}
                  >
                    <Initials person={line} />
                    <span className="hr-ov-what">
                      <b>{nameOf(language, line)}</b>{" "}
                      <span className="hr-ov-sub">
                        {[
                          jobOf(language, line),
                          line.starts_at === null
                            ? shiftName(language, line)
                            : ht(
                                language,
                                "ov_from",
                                shiftName(language, line),
                                line.starts_at,
                              ),
                        ]
                          .filter((part) => part !== "")
                          .join(" · ")}
                      </span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className={`ui-tnone${planned.length > 0 ? " ok" : ""}`}>
            {planned.length > 0 && <Icon name="check" small />}
            {ht(language, planned.length > 0 ? "ov_all_in" : "ov_no_work")}
          </p>
        )}
      </div>
      <a className="ui-btn hr-ov-start" href="#/attendance?show=day">
        {ht(language, "ov_sheet")}
      </a>
    </section>
  );
}

type StepState = "done" | "now" | "back" | "later";

function PayCard({
  language,
  today,
  pay,
  needs,
  wide,
}: {
  language: Language;
  today: string;
  pay: OverviewPay;
  needs: OverviewNeed[];
  wide: boolean;
}) {
  const payroll = pay.payroll;
  const days = daysBetween(today, pay.pay_day);
  const month = monthLabel(language, pay.salary_month);
  // "Net pay, November", as in the picture: the month name without its year.
  const monthName = month.replace(/\s*\d{4}$/, "");
  const yours =
    payroll !== null &&
    needs.some(
      (need) => need.kind === "PAYROLL" && need.run_id === payroll.run_id,
    );
  const lastAt = (type: string) =>
    payroll?.events
      .filter((event) => event.event_type === type)
      .map((event) => event.at)
      .pop() ?? null;
  const steps: { label: string; state: StepState; note: string }[] = [];
  if (payroll !== null) {
    const sent =
      payroll.state === "SENT_FOR_APPROVAL" || payroll.state === "APPROVED";
    const approved = payroll.state === "APPROVED";
    const paid = payroll.people > 0 && payroll.paid >= payroll.people;
    const waiting = ht(language, yours ? "ov_s_yours" : "ov_s_waits");
    const doneNote = (at: string | null) =>
      ht(language, "ov_s_done", shortDay(at?.slice(0, 10)));
    steps.push({
      label: ht(language, "ov_s_made"),
      state: "done",
      note: doneNote(lastAt("LIST_MADE")),
    });
    steps.push({
      label: ht(language, "ov_s_sent"),
      state: sent ? "done" : payroll.state === "SENT_BACK" ? "back" : "now",
      note: sent
        ? doneNote(lastAt("SENT_FOR_APPROVAL"))
        : payroll.state === "SENT_BACK"
          ? ht(language, "ov_s_sent_back")
          : waiting,
    });
    steps.push({
      label: ht(language, "ov_s_approved"),
      state: approved ? "done" : sent ? "now" : "later",
      note: approved ? doneNote(lastAt("APPROVED")) : sent ? waiting : "",
    });
    steps.push({
      label: ht(language, "ov_s_paid"),
      state: paid ? "done" : approved ? "now" : "later",
      note: ht(language, "ov_paid_of", payroll.paid, payroll.people),
    });
  }
  return (
    <section
      aria-labelledby="hr-ov-pay"
      className={`ui-card hr-ov-card hr-ov-pay${wide ? " wide" : ""}`}
    >
      <h2 className="hr-ov-h" id="hr-ov-pay">
        {ht(language, "ov_pay")}
      </h2>
      <div className="hr-ov-payhead">
        <div>
          <span className="hr-ov-sub">{ht(language, "ov_next_pay")}</span>
          <b className="hr-ov-big">
            {weekdayText(language, pay.pay_day)}{" "}
            <span className="ui-num">{dayText(pay.pay_day)}</span>
            {days >= 0 && days <= 1 && (
              <span className="hr-ov-soon">
                {" · "}
                {whenText(language, pay.pay_day, today)}
              </span>
            )}
            {days > 1 && (
              <span className="hr-ov-sub">
                {" · "}
                {ht(language, "ov_in_days", days)}
              </span>
            )}
          </b>
        </div>
        {payroll !== null && (
          <div className="hr-ov-net">
            <span className="hr-ov-sub">
              {ht(language, "ov_net_month", monthName)}
            </span>
            <b className="hr-ov-big ui-num">
              {money(payroll.net_pay_usd_cents)}
            </b>
          </div>
        )}
      </div>
      {payroll === null ? (
        <p className="ui-tnone">{ht(language, "ov_no_payroll", month)}</p>
      ) : (
        <ol aria-label={ht(language, "ov_steps", month)} className="hr-steps">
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
      )}
      <div className="hr-ov-payfoot">
        <p>
          {pay.open_loans > 0 ? (
            <>
              <b>{countText(language, "ov_loans_open", pay.open_loans)}</b>
              <span className="hr-ov-sub">
                {" · "}
                {ht(language, "ov_owed", money(pay.owed_usd_cents))}
              </span>
            </>
          ) : (
            <span className="hr-ov-sub">{ht(language, "ov_no_loans")}</span>
          )}
        </p>
        <span className="hr-ov-acts">
          <a className="ui-btn" href="#/loans">
            {ht(language, "ov_loans")}
          </a>
          <a
            className="ui-btn"
            href={
              payroll === null
                ? "#/payroll"
                : `#/payroll/${encodeURIComponent(payroll.run_id)}`
            }
          >
            {ht(language, "ov_open_payroll")}
          </a>
        </span>
      </div>
    </section>
  );
}

function comingText(language: Language, item: ComingItem): string {
  const job = jobOf(language, item);
  switch (item.kind) {
    case "START":
    case "LAST_DAY": {
      const what = ht(language, `ov_k_${item.kind}` as const);
      return job === "" ? what : ht(language, "ov_with_job", what, job);
    }
    case "ANNIVERSARY":
      return ht(language, "ov_years", item.years ?? 0);
    case "FILE_EXPIRES":
      return ht(
        language,
        "ov_expires",
        item.document_kind === "ID_CARD" ||
          item.title === undefined ||
          item.title === ""
          ? codeText(language, "dk_", item.document_kind ?? "")
          : item.title,
      );
    default:
      return ht(language, `ov_k_${item.kind}` as const);
  }
}

function ComingCard({
  language,
  items,
  wide,
}: {
  language: Language;
  items: ComingItem[];
  wide: boolean;
}) {
  return (
    <section
      aria-labelledby="hr-ov-coming"
      className={`ui-card hr-ov-card hr-ov-coming${wide ? " wide" : ""}`}
    >
      <h2 className="hr-ov-h" id="hr-ov-coming">
        {ht(language, "ov_coming")}{" "}
        <span className="hr-ov-note">{ht(language, "ov_30")}</span>
      </h2>
      {items.length === 0 ? (
        <p className="ui-tnone">{ht(language, "ov_none_coming")}</p>
      ) : (
        <ul className="hr-ov-coming-list">
          {items.map((item) => (
            <li key={`${item.day}:${item.kind}:${item.employee_id}`}>
              <a
                className="hr-ov-line"
                href={`#/employees/${encodeURIComponent(item.employee_id)}`}
              >
                <span className="hr-ov-day ui-num">{shortDay(item.day)}</span>
                <Initials person={item} />
                <span className="hr-ov-what">
                  <b>{nameOf(language, item)}</b>
                  {" · "}
                  {comingText(language, item)}
                </span>
                {item.kind === "FILE_EXPIRES" && (
                  <Chip tone="warn">{ht(language, "ov_expires_soon")}</Chip>
                )}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function HrOverviewPage({
  language,
  propertyId,
  active,
  api = defaultHrApi,
}: HrOverviewPageProps) {
  const ready = active && propertyId !== "";
  const read = useCallback(() => api.overview(propertyId), [api, propertyId]);
  const answer = useRead<HrOverview>(ready, read);
  const [adding, setAdding] = useState(false);
  const readChoices = useCallback(
    () => api.choices(propertyId),
    [api, propertyId],
  );
  const choices = useRead<HrChoices>(
    ready && answer.data?.can_add_employee === true,
    readChoices,
  );
  if (propertyId === "") return <NoProperty language={language} />;
  const data = answer.data;
  const hasPay = data?.pay !== undefined;
  const hasComing = data?.coming_up !== undefined;
  return (
    <>
      <PageHead
        actions={
          data?.can_add_employee === true && (
            <button
              className="ui-btn"
              disabled={choices.data === null}
              onClick={() => {
                setAdding(true);
              }}
              type="button"
            >
              <Icon name="userplus" small />
              {ht(language, "e_add")}
            </button>
          )
        }
        sub={<p>{ht(language, "ov_sub")}</p>}
      />
      {data === null ? (
        <Waiting
          failed={answer.failed}
          language={language}
          onRetry={answer.reload}
        />
      ) : (
        <div className="hr-ov">
          <NeedsCard
            answer={data}
            language={language}
            wide={data.today_sheet === undefined}
          />
          {data.today_sheet !== undefined && (
            <TodayCard
              language={language}
              sheet={data.today_sheet}
              today={data.today}
            />
          )}
          {data.pay !== undefined && (
            <PayCard
              language={language}
              needs={data.needs}
              pay={data.pay}
              today={data.today}
              wide={!hasComing}
            />
          )}
          {data.coming_up !== undefined && (
            <ComingCard
              items={data.coming_up}
              language={language}
              wide={!hasPay}
            />
          )}
        </div>
      )}
      {adding && choices.data !== null && (
        <AddEmployeeDialog
          api={api}
          choices={choices.data}
          language={language}
          onClose={() => {
            setAdding(false);
          }}
          onSaved={(made) => {
            setAdding(false);
            openPageInAddress("employees", false, made.employee_id);
          }}
          propertyId={propertyId}
        />
      )}
    </>
  );
}
