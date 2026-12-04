// AI staff design PR 3 (DL-367, mock-up 04/12/2026): one page for each AI, at the address its
// history page had. The page head shows the AI's face, name, one line on what it does and its
// status; the Owner also gets an On and Off switch that asks for a reason in a small box and
// saves through the same settings save as before (only On or Off changes). Under the head are
// the tabs Today, Chats (Work log for the Accountant AI) and Settings (only for a person with
// the AI's manage right, who also gets the switch). The menu item and an old link open Today;
// links that meant the history open "?tab=chats". The status and This month come from the AI
// team day read; the server checks every right again.

import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  type AiOfficeApi,
  AiOfficeForbiddenError,
  type AiStaffCard,
} from "../aioffice/aiOfficeClient";
import { staffWork } from "../aioffice/officeParts";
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
import { AiFace, type AiStaffId, AiStatus, aiStatus } from "./AiFace";
import { AI_MANAGE, type AiPageTab, aiPageHash } from "./aiPages";
import { aiLine, aiName, ast } from "./text";

/** Turns an AI on or off: reads its settings and saves them back as they were, with only On or
 *  Off changed and the reason. Throws the AI's own errors. */
export interface AiPower {
  turn: (propertyId: string, enabled: boolean, reason: string) => Promise<void>;
  /** What On and Off mean for this AI (the words of its settings card). */
  onText: (language: Language) => string;
  offText: (language: Language) => string;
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
  | { kind: "ready"; card: AiStaffCard | null }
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
            staff={staff}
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
          <p className="ui-small ui-muted">{ast(language, "settings_moved")}</p>
          {/* Drawn again after the switch saves, so the cards read the new version. */}
          <div className="ui-stack" key={revision}>
            {settings(active)}
          </div>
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

function TodayTab({
  staff,
  language,
  day,
  mayManage,
  onRetry,
}: {
  staff: AiStaffId;
  language: Language;
  day: DayState;
  mayManage: boolean;
  onRetry: () => void;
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
  const percent = card.month_used_percent;
  return (
    <div className="ais-today">
      <section aria-labelledby={`ais-${staff}-day`} className="ui-card">
        <h2 id={`ais-${staff}-day`}>{ast(language, "today_title")}</h2>
        <p>{staffWork(language, card)}</p>
      </section>
      <section aria-labelledby={`ais-${staff}-month`} className="ui-card">
        <h2 id={`ais-${staff}-month`}>{ast(language, "month_title")}</h2>
        {card.month_cost !== null &&
        card.monthly_limit !== null &&
        percent !== null ? (
          <>
            <p className="ais-month ui-num">
              {ast(
                language,
                "month_cost",
                card.month_cost,
                card.monthly_limit,
                percent,
              )}
            </p>
            <div
              aria-hidden="true"
              className="ais-meter"
              data-status={aiStatus(card.enabled, percent)}
            >
              <span style={{ width: `${String(Math.min(100, percent))}%` }} />
            </div>
            <p className="ui-small ui-muted">{ast(language, "month_warn")}</p>
          </>
        ) : (
          <p className="ui-muted">{ast(language, "month_no_cost")}</p>
        )}
        {mayManage && (
          <a className="ais-link" href={aiPageHash(staff, "settings")}>
            {ast(language, "change_in_settings")}
          </a>
        )}
      </section>
    </div>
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
