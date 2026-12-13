// AI staff design PR 2 (DL-366, mock-up 04/12/2026, first board): the top of the AI team page.
// Needs you: what waits for the reader now, at most 5 cards in a fixed order, each with a why
// line and the same buttons as the lists below. Your AI team: one card per AI staff the reader
// may open, with its face, status, the day's main number and its cost this month. Today: what
// happened, newest first, at most 10 lines. Everything comes from the day the page already reads.

import { type ReactNode, useState } from "react";

import {
  AiFace,
  AiStatus,
  aiStatus,
  NEAR_LIMIT_PERCENT,
} from "../aistaff/AiFace";
import { aiPageHash } from "../aistaff/aiPages";
import { dayText } from "../shell/format";
import { CardGrid } from "../shell/layouts";
import { hashForPage } from "../shell/navigation";
import { Chip } from "../shell/ui";
import type { Language } from "../signInText";
import type {
  AiOfficeDay,
  AiStaffCard,
  BooksCheck,
  OfficeFaq,
  OfficeHandover,
  OfficeSuggestion,
  OfficeTask,
} from "./aiOfficeClient";
import {
  name,
  type OfficeView,
  RecordLinks,
  staffWork,
  whenOn,
} from "./officeParts";
import { type AoTextKey, aot, dayName } from "./text";

/** At most this many Needs you cards before See all. */
export const NEEDS_SHOWN = 5;
/** At most this many Today lines. */
export const TODAY_SHOWN = 10;

export type Need =
  | { kind: "handover"; item: OfficeHandover }
  | { kind: "suggestion"; item: OfficeSuggestion }
  | { kind: "task"; item: OfficeTask }
  | { kind: "faq"; item: OfficeFaq }
  | { kind: "books"; books: BooksCheck }
  | { kind: "limit"; card: AiStaffCard };

/** What waits for the reader today, in the agreed order: hand-overs with no answer, open
 *  suggestions, late tasks, open FAQ suggestions, the Books check, an AI at 80% or more of its
 *  limit. Only today: an earlier day's open items show in its lists. */
export function needsYou(data: AiOfficeDay): Need[] {
  if (data.day !== data.today) return [];
  const needs: Need[] = [
    ...data.handovers
      .filter((item) => item.status === "WAITING")
      .map((item): Need => ({ kind: "handover", item })),
    ...data.suggestions
      .filter((item) => item.open)
      .map((item): Need => ({ kind: "suggestion", item })),
    ...data.tasks
      .filter((item) => item.status === "LATE")
      .map((item): Need => ({ kind: "task", item })),
    ...(data.faq ?? [])
      .filter((item) => item.open)
      .map((item): Need => ({ kind: "faq", item })),
  ];
  for (const card of data.staff) {
    const books = card.books;
    if (
      books !== null &&
      (books.status === "FAILED" ||
        (books.status === "DONE" && books.fix + books.check > 0))
    )
      needs.push({ kind: "books", books });
  }
  for (const card of data.staff)
    if (
      card.enabled &&
      card.history &&
      (card.month_used_percent ?? 0) >= NEAR_LIMIT_PERCENT
    )
      needs.push({ kind: "limit", card });
  return needs;
}

function staffName(language: Language, staff: AiStaffCard["staff"]) {
  return aot(language, `st_${staff}`);
}

/** The AI that passed a hand-over to the office. */
export function handoverStaff(item: OfficeHandover): AiStaffCard["staff"] {
  return item.source === "Tenant helper" ? "TENANT_HELPER" : "FRONT_DESK_AI";
}

/** Who a hand-over was sent to ("Sophea, the Manager"). */
export function sentTo(language: Language, item: OfficeHandover): string {
  return [
    ...item.sent_to,
    ...(item.to_manager ? [aot(language, "ho_manager")] : []),
  ].join(", ");
}

export interface NeedActions {
  /** Give task and Not now on a suggestion; Add to FAQ and No on an FAQ suggestion. */
  canGive: boolean;
  canFaq: boolean;
  busy: boolean;
  onGive: (number: number) => void;
  onNotNow: (number: number) => void;
  onFaq: (number: number, decision: "ADD" | "NO") => void;
  onOpen: (view: OfficeView) => void;
}

/** The share of a row a card takes on a wide screen, of 6: three in a row, and the cards left
 *  over share the last rows, so no card is alone in a row (5 = 3 + 2, 4 = 2 + 2, 7 = 3 + 2 + 2). */
export function needSpan(index: number, count: number): 2 | 3 | 6 {
  if (count === 1) return 6;
  if (count === 2) return 3;
  const left = count % 3;
  if (left === 1 && index >= count - 4) return 3;
  if (left === 2 && index >= count - 2) return 3;
  return 2;
}

/** One Needs you card (also on the AI Manager's Today tab, DL-368). */
export function NeedCard({
  language,
  day,
  need,
  actions,
  span,
}: {
  language: Language;
  day: string;
  need: Need;
  actions: NeedActions;
  span: 2 | 3 | 6;
}) {
  let staff: AiStaffCard["staff"] | null = "AI_MANAGER";
  let top: string;
  let chip: {
    tone: "ok" | "warn" | "err" | "info" | "neutral";
    key: AoTextKey;
  } | null;
  let title: string;
  let body: ReactNode = null;
  let why: ReactNode = null;
  let buttons: ReactNode = null;
  switch (need.kind) {
    case "handover": {
      const item = need.item;
      staff = handoverStaff(item);
      top = aot(
        language,
        "nd_top",
        staffName(language, staff),
        aot(language, "nd_k_handover"),
        item.time,
      );
      chip = { tone: "warn", key: "nd_c_no_answer" };
      title = aot(
        language,
        "nd_ho_title",
        name(language, item.who_en, item.who_km),
      );
      body = item.summary;
      const to = sentTo(language, item);
      why = to === "" ? null : aot(language, "nd_ho_why", to, item.time);
      buttons = (
        <a className="ui-btn" href={hashForPage("tgcontact")}>
          {aot(language, "nd_open_chat")}
        </a>
      );
      break;
    }
    case "suggestion": {
      const item = need.item;
      top = aot(
        language,
        "nd_top",
        staffName(language, "AI_MANAGER"),
        aot(language, "nd_k_suggestion"),
        whenOn(day, item.made_on, item.time),
      );
      // The top line already says "suggestion": no tag repeats it (owner, 5 Dec 2026).
      chip = null;
      title = language === "km" ? item.text_km : item.text_en;
      const who = name(language, item.employee, item.employee_km);
      body =
        who === ""
          ? aot(language, "nd_sg_nobody")
          : item.due_on === null
            ? aot(language, "nd_sg_who", who)
            : aot(language, "nd_sg_give", who, dayText(item.due_on));
      why =
        item.unit_id === null && item.problem_report_id === null ? null : (
          <RecordLinks
            language={language}
            report={item.problem_report}
            reportId={item.problem_report_id}
            unit={item.unit}
            unitId={item.unit_id}
          />
        );
      buttons = !actions.canGive ? null : (
        <>
          {item.employee_id !== null && (
            <button
              className="ui-btn"
              disabled={actions.busy}
              onClick={() => {
                actions.onGive(item.number);
              }}
              type="button"
            >
              {aot(language, "sg_give")}
            </button>
          )}
          <button
            className="ui-btn"
            disabled={actions.busy}
            onClick={() => {
              actions.onNotNow(item.number);
            }}
            type="button"
          >
            {aot(language, "sg_not_now")}
          </button>
        </>
      );
      break;
    }
    case "task": {
      const item = need.item;
      staff = item.ai_suggested ? "AI_MANAGER" : null;
      top = aot(language, item.ai_suggested ? "nd_k_task_ai" : "nd_k_task");
      chip = { tone: "err", key: "tk_LATE" };
      title = `${item.number} · ${language === "km" ? item.title_km : item.title_en}`;
      body = aot(
        language,
        "nd_tk_given",
        name(language, item.employee, item.employee_km),
      );
      why = aot(language, "nd_tk_why", dayText(item.due_on));
      buttons = (
        <button
          className="ui-btn"
          onClick={() => {
            actions.onOpen("tasks");
          }}
          type="button"
        >
          {aot(language, "nd_open_tasks")}
        </button>
      );
      break;
    }
    case "faq": {
      const item = need.item;
      top = aot(
        language,
        "nd_top",
        staffName(language, "AI_MANAGER"),
        aot(language, "nd_k_faq"),
        item.time,
      );
      // The top line already says "FAQ": no tag repeats it (owner, 5 Dec 2026).
      chip = null;
      title = aot(language, "nd_fq_title");
      body = (
        <>
          <b>{language === "km" ? item.question_km : item.question_en}</b>
          <br />
          {language === "km" ? item.answer_km : item.answer_en}
        </>
      );
      why = aot(language, "nd_fq_why", aot(language, `fq_${item.for_bots}`));
      buttons = !actions.canFaq ? null : (
        <>
          <button
            className="ui-btn"
            disabled={actions.busy}
            onClick={() => {
              actions.onFaq(item.number, "ADD");
            }}
            type="button"
          >
            {aot(language, "fq_add")}
          </button>
          <button
            className="ui-btn"
            disabled={actions.busy}
            onClick={() => {
              actions.onFaq(item.number, "NO");
            }}
            type="button"
          >
            {aot(language, "fq_say_no")}
          </button>
        </>
      );
      break;
    }
    case "books": {
      const books = need.books;
      staff = "ACCOUNTANT_AI";
      top = aot(
        language,
        "nd_top_short",
        staffName(language, staff),
        aot(language, "nd_k_books"),
      );
      const failed = books.status === "FAILED";
      chip = failed
        ? { tone: "err", key: "nd_c_failed" }
        : { tone: "warn", key: "nd_c_fix" };
      title = failed
        ? aot(language, "nd_bk_failed")
        : aot(language, "nd_bk_title", books.fix, books.check);
      why = aot(language, "nd_bk_why");
      buttons = (
        <a className="ui-btn" href={hashForPage("bookscheck")}>
          {aot(language, "nd_open_books")}
        </a>
      );
      break;
    }
    case "limit": {
      const card = need.card;
      staff = card.staff;
      top = aot(
        language,
        "nd_top_short",
        staffName(language, staff),
        aot(language, "nd_k_limit"),
      );
      chip = null;
      title = aot(
        language,
        "nd_lm_title",
        staffName(language, staff),
        card.month_used_percent ?? 0,
      );
      why = aot(
        language,
        "nd_lm_why",
        card.month_cost ?? "",
        card.monthly_limit ?? "",
      );
      buttons = (
        <a className="ui-btn" href={aiPageHash(staff, "chats")}>
          {aot(language, "st_history")}
        </a>
      );
      break;
    }
  }
  return (
    <article
      aria-label={title}
      className="ui-card ait-need"
      data-need={need.kind}
      data-span={span}
    >
      <div className="ait-need-top">
        {staff === null ? (
          <span aria-hidden="true" className="ait-dot" />
        ) : (
          <AiFace staff={staff} />
        )}
        <span>{top}</span>
        {chip !== null ? (
          <Chip tone={chip.tone}>{aot(language, chip.key)}</Chip>
        ) : (
          need.kind === "limit" && (
            <AiStatus
              code={aiStatus(need.card.enabled, need.card.month_used_percent)}
              language={language}
            />
          )
        )}
      </div>
      <h3>{title}</h3>
      {body !== null && <p className="ait-body">{body}</p>}
      {why !== null && (
        <p className="ait-why ui-small">
          <b>{aot(language, "nd_why")}</b> {why}
        </p>
      )}
      {buttons !== null && <div className="ao-actions">{buttons}</div>}
    </article>
  );
}

export function NeedsYou({
  language,
  data,
  actions,
}: {
  language: Language;
  data: AiOfficeDay;
  actions: NeedActions;
}) {
  const [all, setAll] = useState(false);
  const needs = needsYou(data);
  const shown = all ? needs : needs.slice(0, NEEDS_SHOWN);
  return (
    <section aria-labelledby="ait-needs" className="ait-section">
      <div className="ait-head">
        <h2 id="ait-needs">{aot(language, "nd_title")}</h2>
        {needs.length > 0 && (
          <Chip tone="warn">{aot(language, "nd_waiting", needs.length)}</Chip>
        )}
        {needs.length > NEEDS_SHOWN && (
          <button
            aria-expanded={all}
            className="ui-btn link"
            onClick={() => {
              setAll(!all);
            }}
            type="button"
          >
            {all
              ? aot(language, "nd_fewer")
              : aot(language, "nd_all", needs.length)}
          </button>
        )}
      </div>
      {needs.length === 0 ? (
        <p className="ui-muted ait-none">{aot(language, "nd_none")}</p>
      ) : (
        <div className="ait-needs">
          {shown.map((need, index) => (
            <NeedCard
              actions={actions}
              day={data.day}
              key={`${need.kind}-${String(index)}`}
              language={language}
              need={need}
              span={needSpan(index, shown.length)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** The card's big number: the one count that tells most about the AI's day. */
const BIG: Record<AiStaffCard["staff"], string> = {
  AI_MANAGER: "suggestions",
  TENANT_HELPER: "answers",
  FRONT_DESK_AI: "answers",
  ACCOUNTANT_AI: "bills_read",
};

/** "$11.40" in cents, or null for any other form (the total line is then left out). */
function cents(money: string | null): number | null {
  const match = /^\$(\d{1,3}(?:,\d{3})*|\d+)\.(\d{2})$/.exec(money ?? "");
  if (match === null) return null;
  return Number((match[1] ?? "").replaceAll(",", "")) * 100 + Number(match[2]);
}

function dollars(amount: number): string {
  const whole = Math.floor(amount / 100).toLocaleString("en-US");
  return `$${whole}.${String(amount % 100).padStart(2, "0")}`;
}

/** The cost line over the cards: the sum of the costs and limits the reader may see. */
export function teamCost(
  cards: readonly AiStaffCard[],
): [string, string] | null {
  let cost = 0;
  let limit = 0;
  for (const card of cards) {
    const used = cents(card.month_cost);
    const most = cents(card.monthly_limit);
    if (used === null || most === null) return null;
    cost += used;
    limit += most;
  }
  return cards.length === 0 ? null : [dollars(cost), dollars(limit)];
}

export function TeamCards({
  language,
  data,
}: {
  language: Language;
  data: AiOfficeDay;
}) {
  const isToday = data.day === data.today;
  const cards = data.staff.filter((card) => card.history);
  const total = teamCost(cards);
  return (
    <section aria-labelledby="ait-team" className="ait-section">
      <div className="ait-head">
        <h2 id="ait-team">{aot(language, "tm_title")}</h2>
        {total !== null && (
          <span className="ui-small ui-muted ui-num">
            {aot(language, "tm_cost", total[0], total[1])}
          </span>
        )}
      </div>
      {cards.length === 0 ? (
        <p className="ui-muted ait-none">{aot(language, "tm_none")}</p>
      ) : (
        <CardGrid className="ao-staff-row">
          {cards.map((card) => {
            const label = staffName(language, card.staff);
            const big = BIG[card.staff];
            const percent = Math.min(100, card.month_used_percent ?? 0);
            return (
              <article
                aria-label={label}
                className="ui-card ao-staff"
                data-staff={card.staff}
                key={card.staff}
              >
                <div className="ait-member">
                  <AiFace size={40} staff={card.staff} />
                  <div>
                    <h3>
                      <a
                        className="ait-open"
                        href={aiPageHash(card.staff, "today")}
                      >
                        {label}
                      </a>
                    </h3>
                    <AiStatus
                      code={aiStatus(card.enabled, card.month_used_percent)}
                      language={language}
                    />
                  </div>
                </div>
                <p className="ait-big">
                  <b className="ui-num">{card.counts[big] ?? 0}</b>{" "}
                  {isToday
                    ? aot(
                        language,
                        "tm_today",
                        aot(language, `tm_big_${big}` as AoTextKey),
                      )
                    : aot(
                        language,
                        "tm_day",
                        aot(language, `tm_big_${big}` as AoTextKey),
                        dayText(data.day),
                      )}
                </p>
                <p className="ao-work">{staffWork(language, card, big)}</p>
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
              </article>
            );
          })}
        </CardGrid>
      )}
    </section>
  );
}

export interface TodayLine {
  /** For the order: the day and time it happened. */
  at: string;
  time: string;
  staff: AiStaffCard["staff"] | null;
  who: string;
  text: string;
  open:
    | { kind: "list"; view: OfficeView; label: string }
    | { kind: "chat"; label: string };
}

/** Two sentences on one line: a full stop after the first unless it has its own. */
function sentences(first: string, second: string): string {
  return /[.?!។]$/.test(first) ? `${first} ${second}` : `${first}. ${second}`;
}

function questionStatus(
  language: Language,
  status: "ANSWERED" | "NO_ANSWER" | "WAITING",
  time: string | null,
): string {
  if (status === "ANSWERED") return aot(language, "td_answered", time ?? "");
  if (status === "NO_ANSWER") return `${aot(language, "qs_no_answer")}.`;
  return aot(language, "td_no_answer");
}

/** What happened on the day, newest first: the AI's suggestions, questions to staff, hand-overs
 *  and FAQ suggestions, and the tasks that ended that day. */
export function todayLines(language: Language, data: AiOfficeDay): TodayLine[] {
  const lines: TodayLine[] = [];
  const manager = staffName(language, "AI_MANAGER");
  for (const item of data.suggestions) {
    const suggested = aot(
      language,
      "td_sg",
      language === "km" ? item.text_km : item.text_en,
    );
    const after =
      item.decision === "GIVEN" && item.task !== null
        ? aot(
            language,
            "td_sg_given",
            name(language, item.task.employee, item.task.employee_km),
            item.task.number,
          )
        : item.decision === "NOT_NOW"
          ? aot(language, "td_sg_not_now")
          : item.open
            ? aot(language, "td_sg_open")
            : aot(language, "sg_not_decided");
    lines.push({
      at: `${item.made_on} ${item.time}`,
      time: whenOn(data.day, item.made_on, item.time),
      staff: "AI_MANAGER",
      who: manager,
      text: sentences(suggested, after),
      open: {
        kind: "list",
        view: "suggestions",
        label: aot(language, "td_l_suggestion"),
      },
    });
  }
  for (const item of data.questions)
    lines.push({
      at: `${data.day} ${item.time}`,
      time: item.time,
      staff: "AI_MANAGER",
      who: manager,
      text: sentences(
        aot(
          language,
          "td_qs",
          name(language, item.employee, item.employee_km),
          language === "km" ? item.question_km : item.question_en,
        ),
        questionStatus(language, item.status, item.answered_time),
      ),
      open: {
        kind: "list",
        view: "questions",
        label: aot(language, "td_l_question"),
      },
    });
  for (const item of data.handovers) {
    const staff = handoverStaff(item);
    const passed = aot(
      language,
      "td_ho",
      name(language, item.who_en, item.who_km),
      sentTo(language, item),
      item.summary,
    );
    const after =
      item.status === "ANSWERED"
        ? aot(
            language,
            "td_ho_answered",
            name(language, item.answered_by, item.answered_by_km),
            item.answered_time ?? "",
          )
        : aot(language, "td_no_answer");
    lines.push({
      at: `${data.day} ${item.time}`,
      time: item.time,
      staff,
      who: staffName(language, staff),
      text: sentences(passed, after),
      open: { kind: "chat", label: aot(language, "td_l_chat") },
    });
  }
  for (const item of data.faq ?? [])
    lines.push({
      at: `${data.day} ${item.time}`,
      time: item.time,
      staff: "AI_MANAGER",
      who: manager,
      text: aot(
        language,
        "td_fq",
        language === "km" ? item.question_km : item.question_en,
      ),
      open: { kind: "list", view: "faq", label: aot(language, "td_l_faq") },
    });
  for (const task of data.tasks) {
    if (
      (task.status !== "DONE" && task.status !== "CANNOT_DO") ||
      task.ended_time === null ||
      (task.ended_on !== null && task.ended_on !== data.day)
    )
      continue;
    const title = language === "km" ? task.title_km : task.title_en;
    lines.push({
      at: `${data.day} ${task.ended_time}`,
      time: task.ended_time,
      staff: null,
      who: aot(
        language,
        task.ai_suggested ? "td_tk_ai" : "td_tk_hand",
        name(language, task.employee, task.employee_km),
      ),
      text: aot(
        language,
        task.status === "DONE" ? "td_tk_done" : "td_tk_cannot",
        task.number,
        title,
      ),
      open: { kind: "list", view: "tasks", label: task.number },
    });
  }
  return lines.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

export function TodayFeed({
  language,
  data,
  onOpen,
}: {
  language: Language;
  data: AiOfficeDay;
  onOpen: (view: OfficeView) => void;
}) {
  const lines = todayLines(language, data);
  const isToday = data.day === data.today;
  return (
    <section aria-labelledby="ait-today" className="ui-card ait-today">
      <h2 id="ait-today">
        {/* An earlier day is named by its date: "This day" was unclear (owner, 5 Dec 2026). */}
        {isToday ? aot(language, "td_title") : dayName(language, data.day)}
      </h2>
      {lines.length === 0 ? (
        <p className="ui-muted">{aot(language, "td_none")}</p>
      ) : (
        <ol className="ait-lines">
          {lines.slice(0, TODAY_SHOWN).map((line, index) => (
            <li key={`${line.at}-${String(index)}`}>
              <span className="ui-num ait-time">{line.time}</span>
              {line.staff === null ? (
                <span aria-hidden="true" className="ait-dot" />
              ) : (
                <AiFace staff={line.staff} />
              )}
              <div className="ait-line">
                <b>{line.who}</b>
                <span>{line.text}</span>
              </div>
              {line.open.kind === "chat" ? (
                <a className="ui-btn link" href={hashForPage("tgcontact")}>
                  {line.open.label}
                </a>
              ) : (
                <button
                  className="ui-btn link"
                  onClick={() => {
                    if (line.open.kind === "list") onOpen(line.open.view);
                  }}
                  type="button"
                >
                  {line.open.label}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      {lines.length > TODAY_SHOWN && (
        <p className="ui-small ui-muted">
          {aot(language, "td_more", lines.length - TODAY_SHOWN)}
        </p>
      )}
      <p className="ui-small ui-muted">{aot(language, "td_note")}</p>
    </section>
  );
}
