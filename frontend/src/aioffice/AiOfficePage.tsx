// AI Manager upgrade step 6 (DL-291, mock-up phase 4 "AI staff · AI office"): the AI office page,
// the first item under AI staff, for the Owner and the Manager (right "AI office"). One day at a
// time (today first): each AI staff's work and its cost this month against its limit, the
// suggestions with what happened and who decided, the staff tasks, the questions to employees,
// the Front desk hand-overs and the FAQ suggestions. Each line opens the record it is about. Only
// the buttons that also exist in the bot change anything: Give task, Change and Not now ("Give
// tasks"), Add to FAQ and No (telegram.faq), and New task (flow 5). The server shows only what the
// reader's rights open, so the Manager sees only the Manager's areas and no cost without the
// right to that AI staff's history.

import { useCallback, useEffect, useState } from "react";

import { dayText } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage, type PageId, queryFromHash } from "../shell/navigation";
import { PageHead } from "../shell/pageHead";
import { Chip } from "../shell/ui";
import type { Language } from "../signInText";
import {
  type AiOfficeApi,
  type AiOfficeDay,
  AiOfficeForbiddenError,
  AiOfficeInvalidError,
  type AiStaffCard,
  type OfficeFaq,
  type OfficeSuggestion,
  type OfficeTask,
  type ReportsPage,
  type TaskPerson,
  addDays,
} from "./aiOfficeClient";
import {
  AiFace,
  AiStatus,
  aiStatus,
  NEAR_LIMIT_PERCENT,
} from "../aistaff/AiFace";
import { NewTaskForm } from "./NewTaskForm";
import { ReportsList, reportsTotal } from "./ReportsList";
import { type AoTextKey, aot, dayName, hasAoText } from "./text";
import "./aiOffice.css";

const HISTORY_PAGE: Record<AiStaffCard["staff"], PageId> = {
  AI_MANAGER: "aihistory",
  TENANT_HELPER: "helperhistory",
  FRONT_DESK_AI: "deskhistory",
  ACCOUNTANT_AI: "accountanthistory",
};

/** The count lines of each AI staff card, in the mock-up's order. */
const COUNT_KEYS: Record<AiStaffCard["staff"], readonly string[]> = {
  AI_MANAGER: [
    "reviews",
    "suggestions",
    "questions",
    "warnings",
    "answers",
    "faq",
  ],
  TENANT_HELPER: ["answers", "handovers"],
  FRONT_DESK_AI: ["answers", "requests", "handovers"],
  ACCOUNTANT_AI: ["bills_read", "bills_not_read"],
};
const EARLIEST_DAYS = 366;

type View =
  | "suggestions"
  | "tasks"
  | "questions"
  | "handovers"
  | "faq"
  | "reports";

const VIEWS: readonly View[] = [
  "suggestions",
  "tasks",
  "questions",
  "handovers",
  "faq",
  "reports",
];

/** "#/aioffice?list=reports" opens that list at once (a link from elsewhere, and the screen check). */
function viewFromHash(hash: string): View | null {
  const wanted = queryFromHash(hash, "list");
  return VIEWS.find((each) => each === wanted) ?? null;
}

function countText(language: Language, key: string, value: number): string {
  const one = `n_${key}_1`;
  const many = `n_${key}`;
  if (value === 1 && hasAoText(one)) return aot(language, one);
  return hasAoText(many)
    ? aot(language, many, value)
    : `${key} ${String(value)}`;
}

/** The day's work as one short line ("2 reviews · 5 suggestions"); zero counts left out. */
export function staffWork(language: Language, card: AiStaffCard): string {
  const parts = COUNT_KEYS[card.staff]
    .filter((key) => (card.counts[key] ?? 0) > 0)
    .map((key) => countText(language, key, card.counts[key] ?? 0));
  const books = card.books;
  if (books !== null) {
    if (books.status === "ASKING") parts.push(aot(language, "books_running"));
    else if (books.status === "NO_AI") parts.push(aot(language, "books_no_ai"));
    else if (books.status === "FAILED")
      parts.push(aot(language, "books_failed"));
    else if (books.fix + books.check > 0)
      parts.push(aot(language, "books_found", books.fix, books.check));
    else parts.push(aot(language, "books_ok"));
  }
  return parts.length === 0 ? aot(language, "st_nothing") : parts.join(" · ");
}

function name(language: Language, en: string | null, km: string | null) {
  return (language === "km" ? km : en) ?? en ?? km ?? "";
}

/** "07:42", or "28/11/2026 07:42" when it happened on another day than the page's. */
function whenOn(day: string, on: string | null, time: string | null): string {
  if (time === null) return "";
  return on === null || on === day ? time : `${dayText(on)} ${time}`;
}

function RecordLinks({
  language,
  unit,
  unitId,
  report,
  reportId,
}: {
  language: Language;
  unit: string | null;
  unitId: string | null;
  report: string | null;
  reportId: string | null;
}) {
  if (unitId === null && reportId === null) return null;
  return (
    <span className="ui-sub2 ao-links">
      {reportId !== null && report !== null && (
        <a
          className="ui-no ui-num"
          href={hashForPage("problems", `pr:${reportId}`)}
        >
          {report}
        </a>
      )}
      {unitId !== null && unit !== null && (
        <a className="ui-no ui-num" href={hashForPage("units", unitId)}>
          {aot(language, "ln_unit", unit)}
        </a>
      )}
    </span>
  );
}

function StaffCards({
  language,
  staff,
}: {
  language: Language;
  staff: readonly AiStaffCard[];
}) {
  return (
    <div className="ui-kpis ao-staff-row">
      {staff.map((card) => {
        const label = aot(language, `st_${card.staff}`);
        const percent = Math.min(100, card.month_used_percent ?? 0);
        return (
          <article
            aria-label={label}
            className="ui-card ao-staff"
            data-staff={card.staff}
            key={card.staff}
          >
            <h3>
              <span>
                <AiFace staff={card.staff} /> {label}
              </span>
              <AiStatus
                code={aiStatus(card.enabled, card.month_used_percent)}
                language={language}
              />
            </h3>
            <p className="ao-work">{staffWork(language, card)}</p>
            {card.month_cost !== null && card.monthly_limit !== null && (
              <>
                <div
                  aria-label={aot(
                    language,
                    "st_used",
                    card.month_used_percent ?? 0,
                  )}
                  aria-valuemax={100}
                  aria-valuemin={0}
                  aria-valuenow={percent}
                  className={`ui-progress${percent >= NEAR_LIMIT_PERCENT ? " ao-high" : ""}`}
                  role="progressbar"
                >
                  <span style={{ width: `${String(percent)}%` }} />
                </div>
                <p className="ui-small ui-muted ui-num">
                  {aot(
                    language,
                    "st_cost",
                    card.month_cost,
                    card.monthly_limit,
                  )}
                </p>
              </>
            )}
            {card.history && (
              <a
                className="ui-no ui-small"
                href={hashForPage(HISTORY_PAGE[card.staff])}
              >
                {aot(language, "st_history")}
              </a>
            )}
          </article>
        );
      })}
    </div>
  );
}

/** Give task with another employee or due day (Change in the bot): who, then when. */
function ChangeForm({
  api,
  language,
  propertyId,
  today,
  suggestion,
  busy,
  onGive,
  onCancel,
}: {
  api: AiOfficeApi;
  language: Language;
  propertyId: string;
  today: string;
  suggestion: OfficeSuggestion;
  busy: boolean;
  onGive: (employee: string, due: string) => void;
  onCancel: () => void;
}) {
  const first =
    suggestion.due_on !== null &&
    suggestion.due_on >= today &&
    suggestion.due_on <= addDays(today, 7)
      ? suggestion.due_on
      : today;
  const [due, setDue] = useState(first);
  const [employee, setEmployee] = useState(suggestion.employee_id ?? "");
  const [people, setPeople] = useState<TaskPerson[] | null>(null);
  const [failed, setFailed] = useState(false);
  const id = `ao-change-${String(suggestion.number)}`;

  useEffect(() => {
    let current = true;
    setFailed(false);
    if (due < today || due > addDays(today, 7)) return undefined;
    api.choices(propertyId, due).then(
      (found) => {
        if (!current) return;
        setPeople(found.people);
        setEmployee((picked) =>
          found.people.some((person) => person.employee_id === picked)
            ? picked
            : "",
        );
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [api, propertyId, due, today]);

  return (
    <div className="ao-change">
      <div className="ui-field">
        <label htmlFor={`${id}-who`}>{aot(language, "sg_who")}</label>
        <select
          id={`${id}-who`}
          onChange={(event) => {
            setEmployee(event.target.value);
          }}
          value={employee}
        >
          <option value="">{aot(language, "sg_pick")}</option>
          {(people ?? []).map((person) => (
            <option key={person.employee_id} value={person.employee_id}>
              {person.name}
            </option>
          ))}
        </select>
        {failed && (
          <p className="ui-error" role="alert">
            {aot(language, "nt_choices_failed")}
          </p>
        )}
      </div>
      <div className="ui-field">
        <label htmlFor={`${id}-when`}>{aot(language, "sg_when")}</label>
        <input
          id={`${id}-when`}
          max={addDays(today, 7)}
          min={today}
          onChange={(event) => {
            setDue(event.target.value);
          }}
          type="date"
          value={due}
        />
      </div>
      <div className="ao-actions">
        <button
          className="ui-btn primary"
          disabled={
            busy || employee === "" || due < today || due > addDays(today, 7)
          }
          onClick={() => {
            onGive(employee, due);
          }}
          type="button"
        >
          {aot(language, "sg_give")}
        </button>
        <button className="ui-btn" onClick={onCancel} type="button">
          {aot(language, "sg_cancel")}
        </button>
      </div>
    </div>
  );
}

function suggestionHappened(
  language: Language,
  item: OfficeSuggestion,
): {
  tone: "ok" | "warn" | "neutral" | "info";
  text: string;
  sub: string | null;
} {
  if (item.decision === "GIVEN" && item.task !== null) {
    const who = name(language, item.task.employee, item.task.employee_km);
    return {
      tone: "ok",
      text: aot(language, "sg_given", item.task.number),
      sub:
        item.task.due_on === null
          ? who
          : aot(language, "sg_given_to", who, dayText(item.task.due_on)),
    };
  }
  if (item.decision === "NOT_NOW") {
    return { tone: "warn", text: aot(language, "sg_not_now"), sub: null };
  }
  if (item.open) {
    return { tone: "info", text: aot(language, "sg_waiting"), sub: null };
  }
  return { tone: "neutral", text: aot(language, "sg_not_decided"), sub: null };
}

function decidedBy(
  language: Language,
  day: string,
  by: string | null,
  role: string | null,
  on: string | null,
  time: string | null,
): string {
  if (by === null) return "–";
  const when = whenOn(day, on, time);
  return aot(language, role === "OFFICE" ? "sg_in_app" : "sg_in_bot", by, when);
}

function taskStatus(language: Language, day: string, task: OfficeTask) {
  if (task.status === "DONE") {
    return (
      <Chip tone="ok">
        {task.ended_time === null
          ? aot(language, "tk_DONE")
          : aot(
              language,
              "tk_DONE_at",
              whenOn(day, task.ended_on, task.ended_time),
            )}
      </Chip>
    );
  }
  if (task.status === "CANNOT_DO") {
    return <Chip tone="err">{aot(language, "tk_CANNOT_DO")}</Chip>;
  }
  if (task.status === "LATE") {
    return <Chip tone="err">{aot(language, "tk_LATE")}</Chip>;
  }
  return <Chip tone="info">{aot(language, "tk_OPEN")}</Chip>;
}

function faqHappened(language: Language, item: OfficeFaq) {
  if (item.decision === "ADDED") {
    return (
      <Chip tone="ok">
        {aot(language, "fq_added")}
        {item.faq_number === null ? "" : ` · Q${String(item.faq_number)}`}
      </Chip>
    );
  }
  if (item.decision === "NO")
    return <Chip tone="warn">{aot(language, "fq_no")}</Chip>;
  if (item.open) return <Chip tone="info">{aot(language, "fq_waiting")}</Chip>;
  return <Chip tone="neutral">{aot(language, "fq_not_decided")}</Chip>;
}

export function AiOfficePage({
  api,
  language,
  propertyId,
  active,
}: {
  api: AiOfficeApi;
  language: Language;
  propertyId: string;
  active: boolean;
}) {
  const [day, setDay] = useState<string | null>(null);
  const [data, setData] = useState<AiOfficeDay | null>(null);
  // The day's reports (DL-292); null when they could not be read, which leaves the rest of the
  // page working.
  const [reports, setReports] = useState<ReportsPage | null>(null);
  const [state, setState] = useState<
    "loading" | "ready" | "failed" | "forbidden"
  >("loading");
  // "#/aioffice?new=task" opens New task at once (a link from elsewhere, and the screen check).
  const [openNew] = useState(
    () => queryFromHash(window.location.hash, "new") === "task",
  );
  const [view, setView] = useState<View>(() =>
    openNew ? "tasks" : (viewFromHash(window.location.hash) ?? "suggestions"),
  );
  const [newTask, setNewTask] = useState(openNew);
  const [changing, setChanging] = useState<number | null>(null);
  const [acting, setActing] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "ok" | "warn";
    text: string;
  } | null>(null);

  const load = useCallback(
    async (wanted: string | null, quiet = false) => {
      if (!quiet) setState("loading");
      try {
        const [found, feed] = await Promise.all([
          api.day(propertyId, wanted),
          api
            .reports(propertyId, { day: wanted, topic: null, search: null })
            .catch(() => null),
        ]);
        setData(found);
        setReports(feed);
        setState("ready");
      } catch (error) {
        setState(
          error instanceof AiOfficeForbiddenError ? "forbidden" : "failed",
        );
      }
    },
    [api, propertyId],
  );

  useEffect(() => {
    if (active && propertyId !== "") void load(day);
  }, [active, propertyId, day, load]);

  function go(next: string | null) {
    setNotice(null);
    setNewTask(false);
    setChanging(null);
    setDay(next);
  }

  function refused(code: string): string {
    const key = `sg_r_${code}`;
    return aot(language, hasAoText(key) ? key : "sg_r_other");
  }

  async function act(
    run: () => Promise<string>,
    done: Partial<Record<string, AoTextKey>>,
  ) {
    setActing(true);
    setNotice(null);
    try {
      const result = await run();
      const key = done[result];
      setNotice(
        key === undefined
          ? { tone: "warn", text: refused(result) }
          : { tone: "ok", text: aot(language, key) },
      );
      if (key !== undefined) setChanging(null);
    } catch (error) {
      setNotice({
        tone: "warn",
        text:
          error instanceof AiOfficeForbiddenError
            ? aot(language, "ao_forbidden")
            : error instanceof AiOfficeInvalidError
              ? refused(error.code.replace(/^AI_OFFICE_/, ""))
              : aot(language, "ao_failed"),
      });
    } finally {
      setActing(false);
      void load(day, true);
    }
  }

  const head = <PageHead active={active} sub={aot(language, "ao_sub")} />;
  if (state === "forbidden") {
    return (
      <>
        {head}
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{aot(language, "ao_forbidden")}</p>
        </div>
      </>
    );
  }
  if (state === "failed") {
    return (
      <>
        {head}
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{aot(language, "ao_failed")}</p>
          <button
            className="ui-btn"
            onClick={() => void load(day)}
            type="button"
          >
            {aot(language, "ao_retry")}
          </button>
        </div>
      </>
    );
  }
  if (state === "loading" || data === null) {
    return (
      <>
        {head}
        <p className="ui-muted" role="status">
          {aot(language, "ao_loading")}
        </p>
      </>
    );
  }

  const isToday = data.day === data.today;
  const earliest = addDays(data.today, -EARLIEST_DAYS);
  const previous = addDays(data.day, -1);
  const next = addDays(data.day, 1);
  const canGive = data.can_give && isToday;
  const lists: [View, AoTextKey, number][] = [
    ["suggestions", "sg_title", data.suggestions.length],
    ["tasks", "tk_title", data.tasks.length],
    ["questions", "qs_title", data.questions.length],
  ];
  if (data.handovers.length > 0) {
    lists.push(["handovers", "ho_title", data.handovers.length]);
  }
  if (data.faq !== null) lists.push(["faq", "fq_title", data.faq.length]);
  lists.push(["reports", "rp_title", reportsTotal(reports)]);
  const shown = lists.some(([id]) => id === view) ? view : "suggestions";

  return (
    <>
      {head}
      <nav aria-label={aot(language, "ao_today")} className="ao-daybar">
        <button
          aria-label={aot(language, "ao_prev")}
          className="ui-btn"
          disabled={previous < earliest}
          onClick={() => {
            go(previous);
          }}
          type="button"
        >
          ‹ {dayText(previous)}
        </button>
        <b data-testid="ao-day">
          {isToday
            ? aot(language, "ao_day_today", dayName(language, data.day))
            : dayName(language, data.day)}
        </b>
        <button
          aria-label={aot(language, "ao_next")}
          className="ui-btn"
          disabled={next > data.today}
          onClick={() => {
            go(next);
          }}
          type="button"
        >
          {dayText(next)} ›
        </button>
        {!isToday && (
          <button
            className="ui-btn link"
            onClick={() => {
              go(null);
            }}
            type="button"
          >
            {aot(language, "ao_today")}
          </button>
        )}
      </nav>

      {notice !== null && (
        <div
          className={`ui-notice ${notice.tone === "ok" ? "info" : "warn"}`}
          role="status"
        >
          <Icon name={notice.tone === "ok" ? "check" : "alert"} />
          <p>{notice.text}</p>
        </div>
      )}

      <StaffCards language={language} staff={data.staff} />

      {/* One list at a time (the app's rule: no two tables stacked on one screen). */}
      <div
        aria-label={aot(language, "ao_lists")}
        className="ui-seg"
        role="group"
      >
        {lists.map(([id, key, count]) => (
          <button
            aria-pressed={shown === id}
            key={id}
            onClick={() => {
              setView(id);
            }}
            type="button"
          >
            {aot(language, key)} <span className="ui-count">{count}</span>
          </button>
        ))}
      </div>

      {shown === "suggestions" && (
        <section aria-labelledby="ao-sg" className="ui-card pad0">
          <div className="ui-chead pad">
            <h2 id="ao-sg">{aot(language, "sg_title")}</h2>
          </div>
          {data.suggestions.length === 0 ? (
            <p className="ui-empty">{aot(language, "sg_none")}</p>
          ) : (
            <div className="ui-tablewrap">
              <table className="ui-table">
                <thead>
                  <tr>
                    <th scope="col">{aot(language, "sg_time")}</th>
                    <th scope="col">{aot(language, "sg_what")}</th>
                    <th scope="col">{aot(language, "sg_suggested")}</th>
                    <th scope="col">{aot(language, "sg_happened")}</th>
                    <th scope="col">{aot(language, "sg_by")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.suggestions.map((item) => {
                    const happened = suggestionHappened(language, item);
                    const who = name(language, item.employee, item.employee_km);
                    return (
                      <tr data-suggestion={item.number} key={item.number}>
                        <td className="ui-num">
                          {whenOn(data.day, item.made_on, item.time)}
                        </td>
                        <td className="wrap">
                          {language === "km" ? item.text_km : item.text_en}
                          <RecordLinks
                            language={language}
                            report={item.problem_report}
                            reportId={item.problem_report_id}
                            unit={item.unit}
                            unitId={item.unit_id}
                          />
                        </td>
                        <td>
                          {who === ""
                            ? aot(language, "sg_no_person")
                            : item.due_on === null
                              ? who
                              : aot(
                                  language,
                                  "sg_due",
                                  who,
                                  dayText(item.due_on),
                                )}
                        </td>
                        <td className="wrap">
                          <Chip tone={happened.tone}>{happened.text}</Chip>
                          {happened.sub !== null && (
                            <span className="ui-sub2">{happened.sub}</span>
                          )}
                          {item.open && canGive && changing !== item.number && (
                            <div className="ao-actions">
                              {item.employee_id !== null && (
                                <button
                                  className="ui-btn primary"
                                  disabled={acting}
                                  onClick={() =>
                                    void act(
                                      () =>
                                        api.decide(propertyId, item.number, {
                                          decision: "GIVE",
                                        }),
                                      { GIVEN: "sg_done_given" },
                                    )
                                  }
                                  type="button"
                                >
                                  {aot(language, "sg_give")}
                                </button>
                              )}
                              <button
                                className="ui-btn"
                                disabled={acting}
                                onClick={() => {
                                  setNotice(null);
                                  setChanging(item.number);
                                }}
                                type="button"
                              >
                                {aot(language, "sg_change")}
                              </button>
                              <button
                                className="ui-btn"
                                disabled={acting}
                                onClick={() =>
                                  void act(
                                    () =>
                                      api.decide(propertyId, item.number, {
                                        decision: "NOT_NOW",
                                      }),
                                    { NOT_NOW: "sg_done_not_now" },
                                  )
                                }
                                type="button"
                              >
                                {aot(language, "sg_not_now")}
                              </button>
                            </div>
                          )}
                          {item.open && canGive && changing === item.number && (
                            <ChangeForm
                              api={api}
                              busy={acting}
                              language={language}
                              onCancel={() => {
                                setChanging(null);
                              }}
                              onGive={(employee, due) =>
                                void act(
                                  () =>
                                    api.decide(propertyId, item.number, {
                                      decision: "GIVE",
                                      employee_id: employee,
                                      due_on: due,
                                    }),
                                  { GIVEN: "sg_done_given" },
                                )
                              }
                              propertyId={propertyId}
                              suggestion={item}
                              today={data.today}
                            />
                          )}
                        </td>
                        <td>
                          {decidedBy(
                            language,
                            data.day,
                            item.decided_by,
                            item.chat_role,
                            item.decided_on,
                            item.decided_time,
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {shown === "tasks" && (
        <section aria-labelledby="ao-tk" className="ui-card pad0">
          <div className="ui-chead pad">
            <h2 id="ao-tk">{aot(language, "tk_title")}</h2>
            {canGive && !newTask && (
              <button
                className="ui-btn primary"
                onClick={() => {
                  setNotice(null);
                  setNewTask(true);
                }}
                type="button"
              >
                <Icon name="plus" />
                {aot(language, "tk_new")}
              </button>
            )}
          </div>
          {canGive && newTask && (
            <NewTaskForm
              api={api}
              language={language}
              onCancel={() => {
                setNewTask(false);
              }}
              onGiven={(number, employee) => {
                setNewTask(false);
                setNotice({
                  tone: "ok",
                  text: aot(language, "nt_given", number, employee),
                });
                void load(day, true);
              }}
              propertyId={propertyId}
              today={data.today}
            />
          )}
          {data.tasks.length === 0 ? (
            <p className="ui-empty">{aot(language, "tk_none")}</p>
          ) : (
            <div className="ui-tablewrap">
              <table className="ui-table">
                <thead>
                  <tr>
                    <th scope="col">{aot(language, "tk_task")}</th>
                    <th scope="col">{aot(language, "tk_employee")}</th>
                    <th scope="col">{aot(language, "tk_due")}</th>
                    <th scope="col">{aot(language, "tk_status")}</th>
                    <th scope="col">{aot(language, "tk_given_by")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.tasks.map((task) => (
                    <tr data-task={task.number} key={task.number}>
                      <td className="wrap">
                        <span className="ui-num">{task.number}</span>{" "}
                        {language === "km" ? task.title_km : task.title_en}
                        {task.details !== null && (
                          <span className="ui-sub2">{task.details}</span>
                        )}
                        <RecordLinks
                          language={language}
                          report={task.problem_report}
                          reportId={task.problem_report_id}
                          unit={task.unit}
                          unitId={task.unit_id}
                        />
                      </td>
                      <td>{name(language, task.employee, task.employee_km)}</td>
                      <td className="ui-num">{dayText(task.due_on)}</td>
                      <td className="wrap">
                        {taskStatus(language, data.day, task)}
                        {task.note !== null && (
                          <span className="ui-sub2">
                            {aot(language, "tk_note", task.note)}
                          </span>
                        )}
                      </td>
                      <td>
                        {aot(
                          language,
                          "tk_given_at",
                          task.given_by ?? "–",
                          whenOn(data.day, task.given_on, task.given_time),
                        )}
                        <span className="ui-sub2">
                          {aot(
                            language,
                            task.ai_suggested ? "tk_ai" : "tk_hand",
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {shown === "questions" && (
        <section aria-labelledby="ao-qs" className="ui-card pad0">
          <div className="ui-chead pad">
            <h2 id="ao-qs">{aot(language, "qs_title")}</h2>
          </div>
          {data.questions.length === 0 ? (
            <p className="ui-empty">{aot(language, "qs_none")}</p>
          ) : (
            <div className="ui-tablewrap">
              <table className="ui-table">
                <thead>
                  <tr>
                    <th scope="col">{aot(language, "qs_time")}</th>
                    <th scope="col">{aot(language, "qs_to")}</th>
                    <th scope="col">{aot(language, "qs_question")}</th>
                    <th scope="col">{aot(language, "qs_answer")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.questions.map((item, index) => (
                    <tr key={`${item.time}-${String(index)}`}>
                      <td className="ui-num">{item.time}</td>
                      <td>{name(language, item.employee, item.employee_km)}</td>
                      <td className="wrap">
                        {language === "km"
                          ? item.question_km
                          : item.question_en}
                        <RecordLinks
                          language={language}
                          report={item.problem_report}
                          reportId={item.problem_report_id}
                          unit={item.unit}
                          unitId={item.unit_id}
                        />
                      </td>
                      <td className="wrap">
                        {item.status === "ANSWERED" ? (
                          <>
                            <Chip tone="ok">
                              {aot(
                                language,
                                item.answer === "YES"
                                  ? "qs_yes"
                                  : item.answer === "NO"
                                    ? "qs_no"
                                    : "qs_replied",
                                item.answered_time ?? "",
                              )}
                            </Chip>
                            {item.note !== null && (
                              <span className="ui-sub2">“{item.note}”</span>
                            )}
                          </>
                        ) : item.status === "NO_ANSWER" ? (
                          <Chip tone="warn">
                            {aot(language, "qs_no_answer")}
                          </Chip>
                        ) : (
                          <Chip tone="info">{aot(language, "qs_waiting")}</Chip>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {shown === "handovers" && (
        <section aria-labelledby="ao-ho" className="ui-card pad0">
          <div className="ui-chead pad">
            <h2 id="ao-ho">{aot(language, "ho_title")}</h2>
          </div>
          <div className="ui-tablewrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th scope="col">{aot(language, "ho_time")}</th>
                  <th scope="col">{aot(language, "ho_from")}</th>
                  <th scope="col">{aot(language, "ho_summary")}</th>
                  <th scope="col">{aot(language, "ho_sent")}</th>
                  <th scope="col">{aot(language, "ho_answer")}</th>
                </tr>
              </thead>
              <tbody>
                {data.handovers.map((item, index) => (
                  <tr key={`${item.time}-${String(index)}`}>
                    <td className="ui-num">{item.time}</td>
                    <td className="wrap">
                      {name(language, item.who_en, item.who_km)}
                      <span className="ui-sub2">
                        {aot(
                          language,
                          item.source === "Tenant helper"
                            ? "ho_src_tenant"
                            : "ho_src_desk",
                        )}
                      </span>
                    </td>
                    <td className="wrap">
                      <a className="ui-no" href={hashForPage("tgcontact")}>
                        {item.summary}
                      </a>
                    </td>
                    <td className="wrap">
                      {[
                        ...item.sent_to,
                        ...(item.to_manager
                          ? [aot(language, "ho_manager")]
                          : []),
                      ].join(", ")}
                    </td>
                    <td>
                      {item.status === "ANSWERED" ? (
                        <Chip tone="ok">
                          {aot(
                            language,
                            "ho_answered",
                            name(
                              language,
                              item.answered_by,
                              item.answered_by_km,
                            ),
                            item.answered_time ?? "",
                          )}
                        </Chip>
                      ) : (
                        <Chip tone="info">{aot(language, "ho_waiting")}</Chip>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {shown === "faq" && data.faq !== null && (
        <section aria-labelledby="ao-fq" className="ui-card pad0">
          <div className="ui-chead pad">
            <h2 id="ao-fq">{aot(language, "fq_title")}</h2>
          </div>
          {data.faq.length === 0 ? (
            <p className="ui-empty">{aot(language, "fq_none")}</p>
          ) : (
            <div className="ui-tablewrap">
              <table className="ui-table">
                <thead>
                  <tr>
                    <th scope="col">{aot(language, "fq_question")}</th>
                    <th scope="col">{aot(language, "fq_answer")}</th>
                    <th scope="col">{aot(language, "fq_for")}</th>
                    <th scope="col">{aot(language, "fq_happened")}</th>
                    <th scope="col">{aot(language, "fq_by")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.faq.map((item) => (
                    <tr data-faq={item.number} key={item.number}>
                      <td className="wrap">
                        {language === "km"
                          ? item.question_km
                          : item.question_en}
                      </td>
                      <td className="wrap">
                        {item.answer_en}
                        <span className="ui-sub2" lang="km">
                          {item.answer_km}
                        </span>
                      </td>
                      <td>{aot(language, `fq_${item.for_bots}`)}</td>
                      <td className="wrap">
                        {faqHappened(language, item)}
                        {item.open && data.can_faq && isToday && (
                          <div className="ao-actions">
                            <button
                              className="ui-btn primary"
                              disabled={acting}
                              onClick={() =>
                                void act(
                                  () =>
                                    api.faqDecide(
                                      propertyId,
                                      item.number,
                                      "ADD",
                                    ),
                                  {
                                    ADDED: "fq_done_added",
                                  },
                                )
                              }
                              type="button"
                            >
                              {aot(language, "fq_add")}
                            </button>
                            <button
                              className="ui-btn"
                              disabled={acting}
                              onClick={() =>
                                void act(
                                  () =>
                                    api.faqDecide(
                                      propertyId,
                                      item.number,
                                      "NO",
                                    ),
                                  {
                                    NO: "fq_done_no",
                                  },
                                )
                              }
                              type="button"
                            >
                              {aot(language, "fq_say_no")}
                            </button>
                          </div>
                        )}
                      </td>
                      <td>
                        {decidedBy(
                          language,
                          data.day,
                          item.decided_by,
                          item.chat_role,
                          null,
                          item.decided_time,
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {shown === "reports" && (
        <ReportsList
          api={api}
          key={data.day}
          language={language}
          onRetry={() => void load(data.day, true)}
          page={reports}
          propertyId={propertyId}
        />
      )}
    </>
  );
}
