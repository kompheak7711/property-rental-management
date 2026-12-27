// UI v81 round 2 (owner 07/11/2026): Property › Inspections, the menu item of design v81.
// Owner 16/11/2026 ("Both, list first"): the move-out inspections and the Unit checks sent from
// the Staff bot. DL-243: the Joint Inspections at move-in and move-out, and
// "#/inspections/ji:<id>" opens one (the tablet form while it is a Draft).
// DL-340 (owner 04/12/2026, "Full redesign"): like the top inspection apps, the page opens on the
// work to do: the Drafts to go on with, then the Leases that start or end around today with no
// Joint Inspection yet, each with Start. Done and Unit checks are the other two tabs. Needs
// "Read Units" (the menu item's right); the server checks every right again.

import "../joint/joint.css";

import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  JointInspectionForm,
  STATUS_TONE,
  StartMessage,
  type Starter,
  draftsShown,
  inspectionOpened,
  kindTitle,
  nextTurn,
  useStart,
} from "../joint/JointInspectionForm";
import {
  JointError,
  type JointApi,
  type JointKind,
  type JointRow,
  jointApi as defaultJointApi,
} from "../joint/jointClient";
import { Progress } from "../joint/Progress";
import { jt } from "../joint/text";
import { dayText } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { PageHeader } from "../shell/layouts";
import {
  Chip,
  Dialog,
  EmptyState,
  SubTabPanel,
  SubTabs,
  useSubTab,
} from "../shell/ui";
import { useHashDetail } from "../shell/useHashPage";
import type { Language } from "../signInText";
import {
  type InspectionLeaseRow,
  type ProblemsApi,
  ProblemsError,
  type PropertyInspections,
  problemsApi as defaultProblemsApi,
} from "../problems/problemsClient";
import { type DueItem, daysFrom, dueList, shortDay } from "./due";

const TABS = ["todo", "done", "checks"] as const;
type Tab = (typeof TABS)[number];
/** Rows shown before "Show more" on a long list. */
const DUE_SHOWN = 5;
const DONE_SHOWN = 20;
const RECENT_SHOWN = 3;

interface Loaded {
  /** When this read was sent (`nextTurn`). */
  sent: number;
  property: PropertyInspections;
  joint: JointRow[];
}

function newestFirst(a: JointRow, b: JointRow): number {
  return (
    (b.done_at ?? b.inspection_date).localeCompare(
      a.done_at ?? a.inspection_date,
    ) || b.inspection_number.localeCompare(a.inspection_number)
  );
}

function problemsText(language: Language, row: JointRow): string {
  if (row.problems === 0) return jt(language, "problems_none");
  return row.kind === "MOVE_OUT" &&
    row.new_problems !== null &&
    row.new_problems > 0
    ? jt(language, "problems_new", row.problems, row.new_problems)
    : jt(language, "problems_n", row.problems);
}

export function InspectionsPage({
  language,
  active = true,
  api = defaultProblemsApi,
  propertyId = "",
  capabilities = null,
  jointApi = defaultJointApi,
}: {
  language: Language;
  /** Whether the page is on screen; the lists are read each time it is. */
  active?: boolean;
  api?: ProblemsApi;
  propertyId?: string;
  capabilities?: ReadonlySet<string> | null;
  jointApi?: JointApi;
}) {
  const detail = useHashDetail("inspections");
  const may = (capability: string) =>
    capabilities === null || capabilities.has(capability);
  const [data, setData] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState<"page_failed" | "page_right" | null>(
    null,
  );
  const [tab, setTab] = useSubTab<Tab>(TABS, "todo");
  const [starting, setStarting] = useState(false);
  // The list is read after a Start that did not open, or after "Try again", until the newest read
  // ends. A read on coming back to the page alone does not set it (DL-434).
  const [reading, setReading] = useState(false);
  const sequence = useRef(0);

  const load = useCallback(() => {
    if (propertyId === "") return;
    const operation = ++sequence.current;
    const sent = nextTurn();
    setProblem(null);
    void Promise.all([api.inspections(propertyId), jointApi.list(propertyId)])
      .then(([property, joint]) => {
        if (operation !== sequence.current) return;
        setData({ sent, property, joint });
        setReading(false);
      })
      .catch((error: unknown) => {
        if (operation !== sequence.current) return;
        setReading(false);
        setProblem(
          (error instanceof ProblemsError || error instanceof JointError) &&
            error.status === 403
            ? "page_right"
            : "page_failed",
        );
      });
  }, [api, jointApi, propertyId]);
  const loadAgain = useCallback(() => {
    setReading(true);
    load();
  }, [load]);

  // Here and not in the tab or the window, so every tab shows what the list says (DL-432).
  const inList = useStart(language, jointApi, propertyId, "list", loadAgain);
  const inWindow = useStart(
    language,
    jointApi,
    propertyId,
    "window",
    loadAgain,
  );

  const inForm = propertyId !== "" && detail?.startsWith("ji:") === true;
  useEffect(() => {
    if (active && !inForm) load();
  }, [active, inForm, load]);
  const opened = inForm ? detail : null;
  useEffect(() => {
    if (opened !== null) inspectionOpened(propertyId);
  }, [opened, propertyId]);
  const todoShown = active && !inForm && tab === "todo";
  useEffect(() => {
    if (todoShown && data !== null)
      draftsShown(propertyId, data.sent, data.joint);
  }, [todoShown, data, propertyId]);

  if (inForm) {
    const inspectionId = detail.slice(3);
    return (
      <JointInspectionForm
        api={jointApi}
        inspectionId={inspectionId}
        key={`${inspectionId}:${propertyId}`}
        language={language}
        may={may}
        propertyId={propertyId}
      />
    );
  }

  const canRecord = may("joint_inspections.record");
  const notRead = problem !== null && (
    <div className="ui-notice warn" role="status">
      <Icon name="alert" />
      <p>{jt(language, problem)}</p>
      {problem === "page_failed" && (
        <button className="ui-btn" onClick={loadAgain} type="button">
          {jt(language, "retry")}
        </button>
      )}
    </div>
  );
  // A read has no time limit, so the person can start it again here.
  const readingAgain = reading && (
    <div className="ui-notice info" role="status">
      <Icon name="info" />
      <p>{jt(language, "list_again")}</p>
      <button className="ui-btn" onClick={loadAgain} type="button">
        {jt(language, "retry")}
      </button>
    </div>
  );

  if (data === null)
    return (
      <>
        <PageHeader />
        {notRead || (
          <p className="ui-muted" role="status">
            {jt(language, "page_loading")}
          </p>
        )}
      </>
    );

  const today = data.property.as_of;
  const drafts = data.joint
    .filter((row) => row.status === "DRAFT")
    .sort(
      (a, b) =>
        a.inspection_date.localeCompare(b.inspection_date) ||
        a.unit_number.localeCompare(b.unit_number),
    );
  const due = dueList(data.property.leases, today);
  const finished = data.joint
    .filter((row) => row.status !== "DRAFT")
    .sort(newestFirst);
  const late = due.filter((item) => item.when === "late").length;
  const dueToday = due.filter((item) => item.when === "today").length;
  const soon = due.filter((item) => item.when === "soon").length;
  const summary = [
    late > 0 && jt(language, "sum_late", late),
    dueToday > 0 && jt(language, "sum_today", dueToday),
    soon > 0 && jt(language, "sum_week", soon),
    drafts.length > 0 && jt(language, "sum_progress", drafts.length),
  ].filter((part): part is string => part !== false);

  const tabs = [
    {
      id: "todo",
      label: jt(language, "tab_todo"),
      count: drafts.length + due.length,
    },
    {
      id: "done",
      label: jt(language, "tab_done"),
      count: finished.length + data.property.move_outs.length,
    },
    {
      id: "checks",
      label: jt(language, "tab_checks"),
      count: data.property.unit_checks.length,
    },
  ];

  return (
    <>
      <PageHeader
        actions={
          canRecord && (
            <button
              className="ui-btn primary"
              onClick={() => {
                setStarting(true);
              }}
              type="button"
            >
              <Icon name="plus" small />
              {jt(language, "start_new")}
            </button>
          )
        }
        summary={
          summary.length > 0 ? summary.join(" · ") : jt(language, "sum_clear")
        }
      />
      <StartMessage language={language} starter={inList} />
      {notRead || readingAgain}
      <SubTabs
        current={tab}
        idPrefix="insp"
        label={jt(language, "tabs")}
        onChange={(next) => {
          setTab(next as Tab);
        }}
        tabs={tabs}
      />
      <SubTabPanel id={tab} idPrefix="insp">
        {tab === "todo" && (
          <TodoTab
            canRecord={canRecord}
            drafts={drafts}
            due={due}
            language={language}
            onAllDone={() => {
              setTab("done");
            }}
            recent={finished
              .filter((row) => row.status === "DONE")
              .slice(0, RECENT_SHOWN)}
            reading={reading}
            starter={inList}
            today={today}
          />
        )}
        {tab === "done" && (
          <DoneTab
            finished={finished}
            language={language}
            older={data.property.move_outs}
            today={today}
          />
        )}
        {tab === "checks" && (
          <ChecksTab
            checks={data.property.unit_checks}
            language={language}
            today={today}
          />
        )}
      </SubTabPanel>
      {starting && (
        <StartDialog
          canRecord={canRecord}
          language={language}
          leases={data.property.leases}
          onClose={() => {
            setStarting(false);
            inWindow.clear();
          }}
          readingAgain={readingAgain}
          starter={inWindow}
        />
      )}
    </>
  );
}

/** The day at the left of a row: Late, Today or a short day. */
function When({
  language,
  day,
  today,
  late = false,
}: {
  language: Language;
  day: string;
  today: string;
  late?: boolean;
}) {
  const away = daysFrom(today, day);
  return (
    <div className="ji-when">
      {late && away < 0 && (
        <b className="ji-when-late">{jt(language, "late")}</b>
      )}
      {away === 0 && <b className="ji-when-today">{jt(language, "today")}</b>}
      <span className="ui-num">{shortDay(language, day)}</span>
    </div>
  );
}

/** One inspection or Lease in a list: when, what and who, and its one action. */
function Row({
  when,
  title,
  badge,
  sub,
  extra,
  action,
}: {
  when: ReactNode;
  title: ReactNode;
  badge?: ReactNode;
  sub: ReactNode;
  extra?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <li className="ji-row">
      {when}
      <div className="ji-rowmain">
        <p className="ji-rowtitle">
          <b>{title}</b>
          {badge}
        </p>
        <p className="ji-rowsub">{sub}</p>
        {extra}
      </div>
      {action !== undefined && <div className="ji-rowact">{action}</div>}
    </li>
  );
}

function OpenLink({
  language,
  row,
  go,
}: {
  language: Language;
  row: JointRow;
  go?: boolean;
}) {
  return (
    <a
      aria-label={`${jt(language, go === true ? "go_on_btn" : "open_btn")} ${row.inspection_number}`}
      className="ui-btn"
      href={hashForPage("inspections", `ji:${row.inspection_id}`)}
    >
      {jt(language, go === true ? "go_on_btn" : "open_btn")}
    </a>
  );
}

function SectionHead({
  id,
  title,
  count,
  help,
}: {
  id: string;
  title: string;
  count: number;
  help?: string;
}) {
  return (
    <div className="ji-sechead">
      <h2 id={id}>
        {title} <span className="ui-count ui-num">{count}</span>
      </h2>
      {help !== undefined && <p className="ui-small ui-muted">{help}</p>}
    </div>
  );
}

function TodoTab({
  language,
  today,
  drafts,
  due,
  recent,
  canRecord,
  reading,
  starter: { busy, isStarting, start },
  onAllDone,
}: {
  language: Language;
  today: string;
  drafts: JointRow[];
  due: DueItem[];
  recent: JointRow[];
  canRecord: boolean;
  /** The list is being read again: Start is off. */
  reading: boolean;
  starter: Starter;
  onAllDone: () => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? due : due.slice(0, DUE_SHOWN);
  return (
    <>
      {drafts.length > 0 && (
        <section aria-labelledby="ih-go" className="ui-card">
          <SectionHead
            count={drafts.length}
            help={jt(language, "continue_h")}
            id="ih-go"
            title={jt(language, "continue_t")}
          />
          <ul className="ui-plain ji-rows">
            {drafts.map((row) => (
              <Row
                action={
                  <OpenLink go={canRecord} language={language} row={row} />
                }
                badge={
                  <Chip tone={STATUS_TONE.DRAFT}>{jt(language, "DRAFT")}</Chip>
                }
                extra={
                  <Progress
                    language={language}
                    lines={row.lines}
                    marked={row.marked}
                  />
                }
                key={row.inspection_id}
                sub={[row.tenant_name, row.lease_number, row.inspection_number]
                  .filter(Boolean)
                  .join(" · ")}
                title={kindTitle(language, row.unit_number, row.kind)}
                when={
                  <When
                    day={row.inspection_date}
                    language={language}
                    today={today}
                  />
                }
              />
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="ih-due" className="ui-card">
        <SectionHead
          count={due.length}
          help={jt(language, "due_h")}
          id="ih-due"
          title={jt(language, "due_t")}
        />
        {due.length === 0 ? (
          <EmptyState
            line={jt(language, "todo_none")}
            title={jt(language, "todo_none_t")}
          />
        ) : (
          <ul className="ui-plain ji-rows">
            {shown.map((item) => {
              const key = `${item.lease.lease_id}:${item.kind}`;
              const word = jt(
                language,
                isStarting(item.lease.lease_id, item.kind)
                  ? "starting"
                  : "start",
              );
              return (
                <Row
                  action={
                    canRecord && (
                      <button
                        aria-label={`${word} ${kindTitle(language, item.lease.unit_number, item.kind)}`}
                        className="ui-btn"
                        disabled={busy || reading}
                        onClick={() => {
                          void start({
                            lease_id: item.lease.lease_id,
                            kind: item.kind,
                          });
                        }}
                        type="button"
                      >
                        {word}
                      </button>
                    )
                  }
                  key={key}
                  sub={[
                    item.lease.tenant_name,
                    jt(
                      language,
                      item.kind === "MOVE_IN" ? "lease_starts" : "lease_ends",
                      dayText(item.day),
                    ),
                    item.lease.lease_number,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  title={kindTitle(language, item.lease.unit_number, item.kind)}
                  when={
                    <When
                      day={item.day}
                      language={language}
                      late
                      today={today}
                    />
                  }
                />
              );
            })}
          </ul>
        )}
        {!all && due.length > DUE_SHOWN && (
          <button
            className="ui-btn link ji-more"
            onClick={() => {
              setAll(true);
            }}
            type="button"
          >
            {jt(language, "more_n", due.length - DUE_SHOWN)}
          </button>
        )}
      </section>
      {recent.length > 0 && (
        <section aria-labelledby="ih-recent" className="ui-card">
          <SectionHead
            count={recent.length}
            id="ih-recent"
            title={jt(language, "recent_t")}
          />
          <FinishedRows language={language} rows={recent} today={today} />
          <button
            className="ui-btn link ji-more"
            onClick={onAllDone}
            type="button"
          >
            {jt(language, "all_done")}
            <Icon name="chevron" small />
          </button>
        </section>
      )}
    </>
  );
}

function FinishedRows({
  language,
  rows,
  today,
}: {
  language: Language;
  rows: JointRow[];
  today: string;
}) {
  return (
    <ul className="ui-plain ji-rows">
      {rows.map((row) => (
        <Row
          action={<OpenLink language={language} row={row} />}
          badge={
            <Chip tone={STATUS_TONE[row.status]}>
              {jt(language, row.status)}
            </Chip>
          }
          key={row.inspection_id}
          sub={[
            row.tenant_name,
            row.inspection_number,
            problemsText(language, row),
            row.replaces_number !== null &&
              jt(language, "replaces", row.replaces_number),
          ]
            .filter(Boolean)
            .join(" · ")}
          title={kindTitle(language, row.unit_number, row.kind)}
          when={
            <When
              day={(row.done_at ?? row.inspection_date).slice(0, 10)}
              language={language}
              today={today}
            />
          }
        />
      ))}
    </ul>
  );
}

function DoneTab({
  language,
  today,
  finished,
  older,
}: {
  language: Language;
  today: string;
  finished: JointRow[];
  older: PropertyInspections["move_outs"];
}) {
  const [kind, setKind] = useState<JointKind | "">("");
  const [all, setAll] = useState(false);
  const matching = finished.filter((row) => kind === "" || row.kind === kind);
  const shown = all ? matching : matching.slice(0, DONE_SHOWN);
  const kinds = [
    ["", "all"],
    ["MOVE_IN", "MOVE_IN"],
    ["MOVE_OUT", "MOVE_OUT"],
  ] as const;
  return (
    <>
      <section aria-labelledby="ih-done" className="ui-card">
        <div className="ji-sechead ji-sechead-row">
          <h2 id="ih-done">
            {jt(language, "ji_many")}{" "}
            <span className="ui-count ui-num">{matching.length}</span>
          </h2>
          {finished.length > 0 && (
            <div
              aria-label={jt(language, "f_kind")}
              className="ui-seg"
              role="group"
            >
              {kinds.map(([value, key]) => (
                <button
                  aria-pressed={kind === value}
                  key={key}
                  onClick={() => {
                    setKind(value);
                  }}
                  type="button"
                >
                  {jt(language, key)}
                </button>
              ))}
            </div>
          )}
        </div>
        {matching.length === 0 ? (
          <p className="ui-empty">
            {jt(language, finished.length === 0 ? "done_none" : "f_none")}
          </p>
        ) : (
          <FinishedRows language={language} rows={shown} today={today} />
        )}
        {!all && matching.length > DONE_SHOWN && (
          <button
            className="ui-btn link ji-more"
            onClick={() => {
              setAll(true);
            }}
            type="button"
          >
            {jt(language, "more_n", matching.length - DONE_SHOWN)}
          </button>
        )}
      </section>
      {older.length > 0 && (
        <section aria-labelledby="ih-older" className="ui-card">
          <SectionHead
            count={older.length}
            id="ih-older"
            title={jt(language, "older_t")}
          />
          <ul className="ui-plain ji-rows">
            {older.map((row) => (
              <Row
                action={
                  <a
                    aria-label={`${jt(language, "open_btn")} ${row.lease_number ?? row.unit_number}`}
                    className="ui-btn"
                    href={hashForPage("moveout", row.lease_id)}
                  >
                    {jt(language, "open_btn")}
                  </a>
                }
                key={row.inspection_id}
                sub={[
                  row.tenant_name,
                  row.lease_number,
                  jt(language, "findings_n", row.findings),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                title={
                  <a
                    className="ui-no ui-num"
                    href={hashForPage("units", row.unit_id)}
                  >
                    {row.unit_number}
                  </a>
                }
                when={
                  <When
                    day={row.inspection_date}
                    language={language}
                    today={today}
                  />
                }
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function ChecksTab({
  language,
  today,
  checks,
}: {
  language: Language;
  today: string;
  checks: PropertyInspections["unit_checks"];
}) {
  return (
    <section aria-labelledby="ih-checks" className="ui-card">
      <SectionHead
        count={checks.length}
        id="ih-checks"
        title={jt(language, "tab_checks")}
      />
      {checks.length === 0 ? (
        <EmptyState
          line={jt(language, "uc_none")}
          title={jt(language, "uc_none_t")}
        />
      ) : (
        <ul className="ui-plain ji-rows">
          {checks.map((row) => (
            <Row
              extra={
                <p className="ji-rowsub">
                  {row.reports.length === 0 ? (
                    <Chip tone="ok">{jt(language, "reports_none")}</Chip>
                  ) : (
                    row.reports.map((report, index) => (
                      <span key={report.report_id}>
                        {index > 0 && ", "}
                        <a
                          className="ui-num ji-link"
                          href={hashForPage(
                            "problems",
                            `pr:${report.report_id}`,
                          )}
                        >
                          {report.report_number}
                        </a>
                      </span>
                    ))
                  )}
                </p>
              }
              key={row.check_id}
              sub={jt(
                language,
                "checked_by",
                language === "km" && row.checked_by_km !== null
                  ? row.checked_by_km
                  : row.checked_by_en,
              )}
              title={
                <>
                  <a
                    className="ui-no ui-num"
                    href={hashForPage("units", row.unit_id)}
                  >
                    {row.unit_number}
                  </a>
                  {` · ${jt(language, `k_${row.kind}`)}`}
                </>
              }
              when={
                <When day={row.check_date} language={language} today={today} />
              }
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Start inspection: find the Unit or tenant; the app finds its Lease. */
function StartDialog({
  language,
  leases,
  canRecord,
  readingAgain,
  starter,
  onClose,
}: {
  language: Language;
  leases: InspectionLeaseRow[];
  canRecord: boolean;
  /** The line that the list is being read again: Start is off. */
  readingAgain: ReactNode;
  starter: Starter;
  onClose: () => void;
}) {
  const { busy, isStarting, start } = starter;
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const found = leases
    .filter(
      (lease) =>
        words === "" ||
        [lease.unit_number, lease.tenant_name ?? "", lease.lease_number ?? ""]
          .join(" ")
          .toLowerCase()
          .includes(words),
    )
    .slice(0, 8);
  const choice = (lease: InspectionLeaseRow, kind: JointKind) => {
    const live = kind === "MOVE_IN" ? lease.move_in : lease.move_out;
    if (live?.status === "DRAFT")
      return (
        <a
          className="ui-btn"
          href={hashForPage("inspections", `ji:${live.inspection_id}`)}
        >
          {jt(language, "go_on", live.inspection_number)}
        </a>
      );
    if (live !== null || !canRecord) return null;
    if (kind === "MOVE_IN" && lease.status !== "SIGNED") return null;
    const word = jt(
      language,
      isStarting(lease.lease_id, kind) ? "starting" : kind,
    );
    return (
      <button
        aria-label={`${word} ${lease.unit_number}`}
        className="ui-btn"
        disabled={busy || Boolean(readingAgain)}
        onClick={() => {
          void start({ lease_id: lease.lease_id, kind });
        }}
        type="button"
      >
        {word}
      </button>
    );
  };
  return (
    <Dialog
      busy={busy}
      closeLabel={jt(language, "close")}
      onClose={onClose}
      title={jt(language, "start_t")}
    >
      <p className="ui-small ui-muted">{jt(language, "start_help")}</p>
      <div className="ui-field">
        <label htmlFor="insp-find">{jt(language, "start_find")}</label>
        <input
          autoComplete="off"
          className="ji-input"
          id="insp-find"
          onChange={(event) => {
            setQuery(event.currentTarget.value);
          }}
          type="search"
          value={query}
        />
      </div>
      <StartMessage language={language} starter={starter} />
      {readingAgain}
      {found.length === 0 ? (
        <p className="ui-empty">{jt(language, "start_none")}</p>
      ) : (
        <ul className="ui-plain ji-rows ji-pickrows">
          {found.map((lease) => (
            <li className="ji-row" key={lease.lease_id}>
              <div className="ji-rowmain">
                <p className="ji-rowtitle">
                  <b className="ui-num">{lease.unit_number}</b>
                  {lease.tenant_name !== null && (
                    <span>{lease.tenant_name}</span>
                  )}
                </p>
                <p className="ji-rowsub ui-num">
                  {[
                    lease.lease_number,
                    `${dayText(lease.start_date)} – ${dayText(lease.move_out_date)}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div className="ji-rowact">
                {choice(lease, "MOVE_IN")}
                {choice(lease, "MOVE_OUT")}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
