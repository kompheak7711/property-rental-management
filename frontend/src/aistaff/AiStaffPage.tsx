// AI staff design PR 3 (DL-367, mock-up 04/12/2026): one page for each AI, at the address its
// history page had. The page head shows the AI's face, name, one line on what it does and its
// status; the Owner also gets an On and Off switch that asks for a reason in a small box and
// saves through the same settings save as before (only On or Off changes). Under the head are
// the tabs Today, Chats (Work log for the Accountant AI) and Settings (only for a person with
// the AI's manage right, who also gets the switch). The menu item and an old link open Today;
// links that meant the history open "?tab=chats". The status and This month come from the AI
// team day read; the server checks every right again.
// PR 4 (DL-368): the Today tab has the day's numbers, the AI's own sections (each AI page gives
// them) and This month with the AI's main setting in one line for the person who may change it.

import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  type AiOfficeApi,
  type AiOfficeDay,
  AiOfficeForbiddenError,
  type AiStaffCard,
} from "../aioffice/aiOfficeClient";
import { COUNT_KEYS } from "../aioffice/officeParts";
import { dayName } from "../aioffice/text";
import { backLabel } from "../shell/backNav";
import { Icon } from "../shell/icons";
import { PageHeader } from "../shell/layouts";
import { hashForPage, pageName } from "../shell/navigation";
import {
  Dialog,
  type SubTab,
  SubTabPanel,
  SubTabs,
  useSubTab,
} from "../shell/ui";
import type { Language } from "../signInText";
import {
  AiFace,
  type AiStaffId,
  AiStatus,
  aiStatus,
  NEAR_LIMIT_PERCENT,
} from "./AiFace";
import { AI_MANAGE, type AiPageTab, aiPageHash } from "./aiPages";
import { aiLine, aiName, type AiStaffTextKey, ast, hasAstText } from "./text";

/** The AI's main setting as one line of This month ("Up to 20 AI answers per tenant a day."). */
export interface MainSetting {
  key: AiStaffTextKey;
  values: (string | number)[];
}

/** Turns an AI on or off: reads its settings and saves them back as they were, with only On or
 *  Off changed and the reason. Throws the AI's own errors. */
export interface AiPower {
  turn: (propertyId: string, enabled: boolean, reason: string) => Promise<void>;
  /** What On and Off mean for this AI (the words of its settings card). */
  onText: (language: Language) => string;
  offText: (language: Language) => string;
  /** Reads the AI's settings for This month's line; none for an AI without one. */
  setting?: (propertyId: string) => Promise<MainSetting | null>;
}

/** What an AI page's own Today sections are drawn from. */
export interface TodayContext {
  data: AiOfficeDay;
  card: AiStaffCard;
  /** Reads the day again (after a decision on a suggestion). */
  refresh: () => void;
}

type SwitchFailure = "changed" | "invalid" | "forbidden" | "failed";

/** The kind of a save error, from the AI clients' own error names. */
export function switchFailure(error: unknown): SwitchFailure {
  const kind = error instanceof Error ? error.name : "";
  if (kind.endsWith("ChangedError")) return "changed";
  if (kind.endsWith("InvalidError")) return "invalid";
  if (kind.endsWith("ForbiddenError")) return "forbidden";
  return "failed";
}

type DayState =
  | { kind: "loading" }
  | { kind: "ready"; data: AiOfficeDay; card: AiStaffCard | null }
  | { kind: "forbidden" }
  | { kind: "failed" };

export interface AiStaffPageProps {
  staff: AiStaffId;
  active: boolean;
  language: Language;
  propertyId: string;
  capabilities: ReadonlySet<string> | null;
  office: Pick<AiOfficeApi, "day">;
  power: AiPower;
  /** The Chats (or Work log) tab, drawn only while it is shown. */
  chats: (shown: boolean) => ReactNode;
  /** The Settings tab's cards, drawn only while it is shown. */
  settings: (shown: boolean) => ReactNode;
  /** The AI's own Today sections, under the day's numbers. */
  today?: (context: TodayContext) => ReactNode;
}

export function AiStaffPage({
  staff,
  active,
  language,
  propertyId,
  capabilities,
  office,
  power,
  chats,
  settings,
  today,
}: AiStaffPageProps) {
  const mayManage = capabilities === null || capabilities.has(AI_MANAGE[staff]);
  const ids: AiPageTab[] = mayManage
    ? ["today", "chats", "settings"]
    : ["today", "chats"];
  const [tab, setTab] = useSubTab<AiPageTab>(ids, "today");
  const [day, setDay] = useState<DayState>({ kind: "loading" });
  const [revision, setRevision] = useState(0);
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const reads = useRef(0);
  const inSettings = tab === "settings";

  // The day is read again after the switch saves and when the Settings tab is left (its cards
  // may have turned the AI on or off).
  useEffect(() => {
    if (!active || propertyId === "") return;
    const ticket = ++reads.current;
    office.day(propertyId, null).then(
      (answer) => {
        if (ticket !== reads.current) return;
        setDay({
          kind: "ready",
          data: answer,
          card: answer.staff.find((card) => card.staff === staff) ?? null,
        });
      },
      (error: unknown) => {
        if (ticket !== reads.current) return;
        setDay({
          kind:
            error instanceof AiOfficeForbiddenError ? "forbidden" : "failed",
        });
      },
    );
  }, [active, propertyId, office, staff, revision, inSettings]);

  const card = day.kind === "ready" ? day.card : null;
  const name = aiName(language, staff);
  const tabs: SubTab[] = ids.map((id) => ({
    id,
    label: ast(
      language,
      id === "today"
        ? "tab_today"
        : id === "settings"
          ? "tab_settings"
          : staff === "ACCOUNTANT_AI"
            ? "tab_log"
            : "tab_chats",
    ),
  }));

  return (
    <>
      <PageHeader
        actions={
          card !== null && (
            <>
              <AiStatus
                code={aiStatus(card.enabled, card.month_used_percent)}
                language={language}
              />
              {mayManage && (
                <button
                  aria-checked={card.enabled}
                  // The name is "Tenant helper On"; only "On" shows (the screen check reads a
                  // role word such as "Manager" inside a button as a role badge).
                  aria-label={`${name} ${ast(language, card.enabled ? "on" : "off")}`}
                  className="ui-btn ais-switch"
                  onClick={() => {
                    setDone(null);
                    setAsking(true);
                  }}
                  role="switch"
                  type="button"
                >
                  <span aria-hidden="true" className="ais-track">
                    <span className="ais-knob" />
                  </span>
                  {ast(language, card.enabled ? "on" : "off")}
                </button>
              )}
            </>
          )
        }
        back={
          <a className="ui-crumb" href={hashForPage("aioffice")}>
            <Icon name="back" small />
            {backLabel(pageName("aioffice", language), language)}
          </a>
        }
        badge={
          <span aria-hidden="true" className="ais-mark">
            {ast(language, "mark")}
          </span>
        }
        lead={<AiFace size={56} staff={staff} />}
        summary={aiLine(language, staff)}
        title={name}
      />
      {done !== null && (
        <div className="ui-notice ok" role="status">
          <Icon name="check" />
          <p>{done}</p>
        </div>
      )}
      <SubTabs
        current={tab}
        idPrefix={`ais-${staff}`}
        label={ast(language, "tabs", name)}
        onChange={(next) => {
          setTab(next as AiPageTab);
        }}
        tabs={tabs}
      />
      {tab === "today" && (
        <SubTabPanel id="today" idPrefix={`ais-${staff}`}>
          <TodayTab
            day={day}
            language={language}
            mayManage={mayManage}
            onRetry={() => {
              setDay({ kind: "loading" });
              setRevision((value) => value + 1);
            }}
            power={power}
            propertyId={propertyId}
            refresh={() => {
              setRevision((value) => value + 1);
            }}
            revision={revision}
            staff={staff}
            today={today}
          />
        </SubTabPanel>
      )}
      {tab === "chats" && (
        <SubTabPanel id="chats" idPrefix={`ais-${staff}`}>
          {chats(active)}
        </SubTabPanel>
      )}
      {tab === "settings" && mayManage && (
        <SubTabPanel id="settings" idPrefix={`ais-${staff}`}>
          {/* DL-370: what the tab is for first, where the settings were at the end. */}
          <p className="ui-small ui-muted">
            {ast(language, "settings_help", name)}
          </p>
          {/* Drawn again after the switch saves, so the cards read the new version. */}
          <div className="ui-stack" key={revision}>
            {settings(active)}
          </div>
          <p className="ui-small ui-muted">{ast(language, "settings_moved")}</p>
        </SubTabPanel>
      )}
      {asking && card !== null && (
        <SwitchDialog
          enabled={card.enabled}
          language={language}
          onClose={() => {
            setAsking(false);
          }}
          onSaved={(enabled) => {
            setAsking(false);
            setDone(ast(language, enabled ? "saved_on" : "saved_off", name));
            setRevision((value) => value + 1);
          }}
          power={power}
          propertyId={propertyId}
          staff={staff}
        />
      )}
    </>
  );
}

/** The word under a number of the day ("answered by the AI"); one or many in English. */
export function numberWord(
  language: Language,
  staff: AiStaffId,
  key: string,
  value: number,
): string {
  // The Tenant helper's and the Front desk AI's answers are the tenants' and customers'.
  const word = key === "answers" && staff !== "AI_MANAGER" ? "ai_answers" : key;
  const one = `n_${word}_1`;
  const many = `n_${word}`;
  if (value === 1 && hasAstText(one)) return ast(language, one);
  return hasAstText(many) ? ast(language, many) : key;
}

function TodayTab({
  staff,
  language,
  day,
  mayManage,
  onRetry,
  power,
  propertyId,
  revision,
  refresh,
  today,
}: {
  staff: AiStaffId;
  language: Language;
  day: DayState;
  mayManage: boolean;
  onRetry: () => void;
  power: AiPower;
  propertyId: string;
  revision: number;
  refresh: () => void;
  today: AiStaffPageProps["today"];
}) {
  if (day.kind === "loading")
    return (
      <p className="ui-muted" role="status">
        {ast(language, "loading")}
      </p>
    );
  if (day.kind === "forbidden")
    return (
      <div className="ui-notice" role="status">
        <Icon name="info" />
        <p>{ast(language, "day_forbidden")}</p>
      </div>
    );
  if (day.kind === "failed" || day.card === null)
    return (
      <div className="ui-notice warn" role="alert">
        <Icon name="alert" />
        <p>{ast(language, "day_failed")}</p>
        <button className="ui-btn" onClick={onRetry} type="button">
          {ast(language, "retry")}
        </button>
      </div>
    );
  const card = day.card;
  const keys = COUNT_KEYS[staff];
  return (
    <div className="ais-today">
      <div className="ais-today-main">
        <section
          aria-labelledby={`ais-${staff}-day`}
          className="ui-card ais-day"
        >
          <h2 id={`ais-${staff}-day`}>
            {ast(language, "day_title", dayName(language, day.data.day))}
          </h2>
          <ul className="ais-nums" data-count={keys.length}>
            {keys.map((key) => {
              const value = card.counts[key] ?? 0;
              return (
                <li key={key}>
                  <b className="ui-num">{value}</b>
                  <span>{numberWord(language, staff, key, value)}</span>
                </li>
              );
            })}
          </ul>
        </section>
        {today?.({ data: day.data, card, refresh })}
      </div>
      <div className="ais-today-side">
        <MonthCard
          card={card}
          language={language}
          mayManage={mayManage}
          power={power}
          propertyId={propertyId}
          revision={revision}
          staff={staff}
        />
      </div>
    </div>
  );
}

/** This month: the cost against the limit, the 80% line and, for the person who may change it,
 *  the AI's main setting. The setting is read while the Today tab is open, and again after the
 *  switch saves. */
function MonthCard({
  staff,
  language,
  card,
  mayManage,
  power,
  propertyId,
  revision,
}: {
  staff: AiStaffId;
  language: Language;
  card: AiStaffCard;
  mayManage: boolean;
  power: AiPower;
  propertyId: string;
  revision: number;
}) {
  const [setting, setSetting] = useState<MainSetting | null>(null);
  const read = power.setting;
  useEffect(() => {
    if (!mayManage || read === undefined || propertyId === "") return;
    let live = true;
    read(propertyId).then(
      (found) => {
        if (live) setSetting(found);
      },
      // The line is left out when the settings cannot be read.
      () => {
        if (live) setSetting(null);
      },
    );
    return () => {
      live = false;
    };
  }, [mayManage, read, propertyId, revision]);

  const percent = card.month_used_percent;
  const status = aiStatus(card.enabled, percent);
  return (
    <section
      aria-labelledby={`ais-${staff}-month`}
      className="ui-card ais-month-card"
    >
      <h2 id={`ais-${staff}-month`}>{ast(language, "month_title")}</h2>
      {card.month_cost !== null &&
      card.monthly_limit !== null &&
      percent !== null ? (
        <>
          <div aria-hidden="true" className="ais-meter" data-status={status}>
            <span style={{ width: `${String(Math.min(100, percent))}%` }} />
          </div>
          <p className="ais-month ui-num">
            {ast(
              language,
              "month_cost",
              card.month_cost,
              card.monthly_limit,
              percent,
            )}
          </p>
          <p
            className={`ui-small ${percent >= NEAR_LIMIT_PERCENT ? "ais-warned" : "ui-muted"}`}
          >
            {ast(language, "month_warn")}
          </p>
        </>
      ) : (
        <p className="ui-muted">{ast(language, "month_no_cost")}</p>
      )}
      {mayManage && setting !== null && (
        <p className="ui-small ui-muted">
          {ast(language, setting.key, ...setting.values)}
        </p>
      )}
      {mayManage && (
        <a className="ais-link" href={aiPageHash(staff, "settings")}>
          {ast(language, "change_in_settings")}
        </a>
      )}
    </section>
  );
}

function SwitchDialog({
  staff,
  language,
  propertyId,
  enabled,
  power,
  onClose,
  onSaved,
}: {
  staff: AiStaffId;
  language: Language;
  propertyId: string;
  enabled: boolean;
  power: AiPower;
  onClose: () => void;
  onSaved: (enabled: boolean) => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const name = aiName(language, staff);
  const next = !enabled;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const why = reason.trim();
    if (why === "") {
      setFailure(ast(language, "reason_missing"));
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      await power.turn(propertyId, next, why);
      onSaved(next);
    } catch (error: unknown) {
      setBusy(false);
      setFailure(ast(language, `sw_${switchFailure(error)}`));
    }
  }

  return (
    <Dialog
      busy={busy}
      closeLabel={ast(language, "cancel")}
      onClose={() => {
        if (!busy) onClose();
      }}
      onSubmit={(event) => void submit(event)}
      submitLabel={ast(
        language,
        busy ? "saving" : next ? "turn_on" : "turn_off",
      )}
      title={ast(language, next ? "turn_on_q" : "turn_off_q", name)}
    >
      <div className="ais-dialog-face">
        <AiFace size={40} staff={staff} />
        <p>
          {next ? power.onText(language) : power.offText(language)}{" "}
          {ast(language, "back_any_time")}
        </p>
      </div>
      <div className="ui-field">
        <label htmlFor={`ais-${staff}-reason`}>
          {ast(language, "reason")}{" "}
          <span className="req">{ast(language, "required")}</span>
        </label>
        <textarea
          aria-describedby={`ais-${staff}-kept`}
          id={`ais-${staff}-reason`}
          maxLength={500}
          onChange={(event) => {
            setReason(event.target.value);
          }}
          required
          rows={3}
          value={reason}
        />
        <span className="ui-small ui-muted" id={`ais-${staff}-kept`}>
          {ast(language, "reason_kept")}
        </span>
      </div>
      {failure !== null && (
        <p className="ui-error" role="alert">
          {failure}
        </p>
      )}
    </Dialog>
  );
}
