// AI staff design PR 4 (DL-368, mock-up 04/12/2026, boards "AI Manager: Today" and "Tenant
// helper: Today"): each AI's own sections of its Today tab, under the day's numbers.
// AI Manager: what waits for the reader (open suggestions and FAQ suggestions, with the same
// buttons as on AI team), the reports sent today and the questions to staff.
// Tenant helper and Front desk AI: the day's hand-overs of that AI, each with its status.
// Accountant AI: last night's Books check and today's lines of the Work log.
// Everything comes from reads the app already has: the AI team day, the Reports list and the
// Accountant AI's history. The server checks every right again.

import { type ReactNode, useEffect, useState } from "react";

import {
  type AccountantAiApi,
  type AccountantAiHistoryItem,
} from "../accountantai/accountantAiClient";
import { didText, resultText } from "../accountantai/AccountantAiHistoryPage";
import { aat } from "../accountantai/text";
import {
  type AiOfficeApi,
  type AiOfficeDay,
  type AiStaffCard,
  type OfficeQuestion,
  type ReportItem,
} from "../aioffice/aiOfficeClient";
import {
  handoverStaff,
  NeedCard,
  type NeedActions,
  needSpan,
  needsYou,
  sentTo,
} from "../aioffice/AiTeam";
import {
  actFailedText,
  booksText,
  name,
  refusedText,
} from "../aioffice/officeParts";
import { Report } from "../aioffice/ReportsList";
import { type AoTextKey, aot } from "../aioffice/text";
import { momentText, todayInPhnomPenh } from "../shell/format";
import { hashForPage } from "../shell/navigation";
import { Chip } from "../shell/ui";
import type { Language } from "../signInText";
import type { AiStaffId } from "./AiFace";
import { aiPageHash } from "./aiPages";
import { ast } from "./text";

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="ait-section">
      <div className="ait-head">
        <h2 id={id}>{title}</h2>
      </div>
      {children}
    </section>
  );
}

/** "07:42" in Phnom Penh. */
function timeOf(iso: string): string {
  const text = momentText(iso);
  return text.split(" ")[1] ?? text;
}

function QuestionChip({
  language,
  item,
}: {
  language: Language;
  item: OfficeQuestion;
}) {
  if (item.status === "ANSWERED")
    return (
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
    );
  if (item.status === "NO_ANSWER")
    return <Chip tone="neutral">{aot(language, "qs_no_answer")}</Chip>;
  return <Chip tone="warn">{aot(language, "nd_c_no_answer")}</Chip>;
}

type ReportsState =
  | { kind: "loading" }
  | { kind: "ready"; items: ReportItem[] }
  | { kind: "failed" };

export function ManagerToday({
  language,
  propertyId,
  office,
  data,
  refresh,
}: {
  language: Language;
  propertyId: string;
  office: Pick<AiOfficeApi, "reports" | "decide" | "faqDecide">;
  data: AiOfficeDay;
  refresh: () => void;
}) {
  const [reports, setReports] = useState<ReportsState>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "ok" | "warn";
    text: string;
  } | null>(null);
  const today = data.today;

  useEffect(() => {
    if (propertyId === "") return;
    let live = true;
    office.reports(propertyId, { day: today, topic: null, search: null }).then(
      (page) => {
        if (live) setReports({ kind: "ready", items: page.items });
      },
      () => {
        if (live) setReports({ kind: "failed" });
      },
    );
    return () => {
      live = false;
    };
  }, [office, propertyId, today]);

  async function act(
    run: () => Promise<string>,
    done: Partial<Record<string, AoTextKey>>,
  ) {
    setBusy(true);
    setNotice(null);
    try {
      const result = await run();
      const key = done[result];
      setNotice(
        key === undefined
          ? { tone: "warn", text: refusedText(language, result) }
          : { tone: "ok", text: aot(language, key) },
      );
    } catch (error) {
      setNotice({ tone: "warn", text: actFailedText(language, error) });
    } finally {
      setBusy(false);
      refresh();
    }
  }

  const isToday = data.day === data.today;
  const actions: NeedActions = {
    canGive: data.can_give && isToday,
    canFaq: data.can_faq && isToday,
    busy,
    onGive: (number) =>
      void act(() => office.decide(propertyId, number, { decision: "GIVE" }), {
        GIVEN: "sg_done_given",
      }),
    onNotNow: (number) =>
      void act(
        () => office.decide(propertyId, number, { decision: "NOT_NOW" }),
        { NOT_NOW: "sg_done_not_now" },
      ),
    onFaq: (number, decision) =>
      void act(() => office.faqDecide(propertyId, number, decision), {
        ADDED: "fq_done_added",
        NO: "fq_done_no",
      }),
    onOpen: (view) => {
      window.location.hash = `${hashForPage("aioffice")}?list=${view}`;
    },
  };
  const waiting = needsYou(data).filter(
    (need) => need.kind === "suggestion" || need.kind === "faq",
  );

  return (
    <>
      <Section id="ais-wait" title={ast(language, "wait_title")}>
        {notice !== null && (
          <div
            className={`ui-notice ${notice.tone === "ok" ? "info" : "warn"}`}
            role="status"
          >
            <p>{notice.text}</p>
          </div>
        )}
        {waiting.length === 0 ? (
          <p className="ui-muted ait-none">{ast(language, "wait_none")}</p>
        ) : (
          <div className="ait-needs">
            {waiting.map((need, index) => (
              <NeedCard
                actions={actions}
                day={data.day}
                key={`${need.kind}-${String(index)}`}
                language={language}
                need={need}
                span={needSpan(index, waiting.length)}
              />
            ))}
          </div>
        )}
      </Section>

      <Section id="ais-reports" title={ast(language, "reports_title")}>
        {reports.kind === "loading" ? (
          <p className="ui-muted" role="status">
            {ast(language, "loading")}
          </p>
        ) : reports.kind === "failed" ? (
          <p className="ui-muted">{ast(language, "reports_failed")}</p>
        ) : reports.items.length === 0 ? (
          <p className="ui-muted ait-none">{ast(language, "reports_none")}</p>
        ) : (
          <div className="ui-card pad0 ais-reps">
            {reports.items.map((item) => (
              <Report
                item={item}
                key={item.id}
                language={language}
                withDay={false}
              />
            ))}
          </div>
        )}
        <a
          className="ais-link"
          href={`${hashForPage("aioffice")}?list=reports`}
        >
          {ast(language, "reports_all")}
        </a>
      </Section>

      <Section id="ais-questions" title={aot(language, "qs_title")}>
        {data.questions.length === 0 ? (
          <p className="ui-muted ait-none">{ast(language, "questions_none")}</p>
        ) : (
          <ol className="ui-card ais-lines">
            {data.questions.map((item, index) => (
              <li key={`${item.time}-${String(index)}`}>
                <span className="ui-num ais-time">{item.time}</span>
                <div className="ais-line">
                  <span className="ui-small ui-muted">
                    {ast(
                      language,
                      "question_to",
                      name(language, item.employee, item.employee_km),
                    )}
                  </span>
                  <span>
                    {language === "km" ? item.question_km : item.question_en}
                  </span>
                </div>
                <QuestionChip item={item} language={language} />
              </li>
            ))}
          </ol>
        )}
      </Section>
    </>
  );
}

/** The hand-overs of the Tenant helper or the Front desk AI on the day, each with its status. */
export function HandoversToday({
  staff,
  language,
  data,
}: {
  staff: AiStaffId;
  language: Language;
  data: AiOfficeDay;
}) {
  const items = data.handovers.filter((item) => handoverStaff(item) === staff);
  return (
    <Section id={`ais-${staff}-ho`} title={ast(language, "ho_title")}>
      {items.length === 0 ? (
        <p className="ui-muted ait-none">{ast(language, "ho_none")}</p>
      ) : (
        <div className="ais-stack">
          {items.map((item, index) => {
            const who = name(language, item.who_en, item.who_km);
            const to = sentTo(language, item);
            return (
              <article
                aria-label={who}
                className="ui-card ais-ho"
                data-status={item.status}
                key={`${item.time}-${String(index)}`}
              >
                <div className="ais-ho-top">
                  <h3>{who}</h3>
                  <span className="ui-num ui-small ui-muted">{item.time}</span>
                  {item.status === "ANSWERED" ? (
                    <Chip tone="ok">
                      {ast(
                        language,
                        "ho_answered",
                        name(language, item.answered_by, item.answered_by_km),
                        item.answered_time ?? "",
                      )}
                    </Chip>
                  ) : (
                    <Chip tone="warn">
                      {ast(
                        language,
                        "ho_waiting",
                        to === "" ? ast(language, "ho_office") : to,
                      )}
                    </Chip>
                  )}
                </div>
                <p>{item.summary}</p>
                <div className="ao-actions">
                  <a className="ui-btn" href={hashForPage("tgcontact")}>
                    {aot(language, "nd_open_chat")}
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <a className="ais-link" href={aiPageHash(staff, "chats")}>
        {ast(language, "chats_all")}
      </a>
    </Section>
  );
}

type WorkState =
  | { kind: "loading" }
  | { kind: "ready"; items: AccountantAiHistoryItem[] }
  | { kind: "failed" };

/** The Accountant AI's night Books check and its Work log lines of the day. */
export function AccountantToday({
  language,
  propertyId,
  api,
  data,
  card,
}: {
  language: Language;
  propertyId: string;
  api: Pick<AccountantAiApi, "history">;
  data: AiOfficeDay;
  card: AiStaffCard;
}) {
  const [work, setWork] = useState<WorkState>({ kind: "loading" });
  const day = data.day;

  useEffect(() => {
    if (propertyId === "") return;
    let live = true;
    api.history(propertyId, null).then(
      (page) => {
        if (live)
          setWork({
            kind: "ready",
            items: page.items.filter(
              (item) => todayInPhnomPenh(new Date(item.occurred_at)) === day,
            ),
          });
      },
      () => {
        if (live) setWork({ kind: "failed" });
      },
    );
    return () => {
      live = false;
    };
  }, [api, propertyId, day]);

  return (
    <>
      {card.books !== null && (
        <Section id="ais-books" title={ast(language, "books_title")}>
          <div className="ui-card ais-books" data-status={card.books.status}>
            <p>{booksText(language, card.books)}</p>
            <a className="ais-link" href={hashForPage("bookscheck")}>
              {aot(language, "nd_open_books")}
            </a>
          </div>
        </Section>
      )}
      <Section id="ais-work" title={ast(language, "work_title")}>
        {work.kind === "loading" ? (
          <p className="ui-muted" role="status">
            {ast(language, "loading")}
          </p>
        ) : work.kind === "failed" ? (
          <p className="ui-muted">{ast(language, "work_failed")}</p>
        ) : work.items.length === 0 ? (
          <p className="ui-muted ait-none">{ast(language, "work_none")}</p>
        ) : (
          <ol className="ui-card ais-lines">
            {work.items.map((item) => (
              <li data-job={item.job} key={item.id}>
                <span className="ui-num ais-time">
                  {timeOf(item.occurred_at)}
                </span>
                <div className="ais-line">
                  <span>
                    <b>{aat(language, `job_${item.job}`)}</b>{" "}
                    {didText(language, item)}
                  </span>
                  <span className="ui-small ui-muted">
                    {`${item.who_name ?? aat(language, "ah_app")} · ${resultText(language, item)}`}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}
        <a className="ais-link" href={aiPageHash("ACCOUNTANT_AI", "chats")}>
          {ast(language, "work_all")}
        </a>
      </Section>
    </>
  );
}
