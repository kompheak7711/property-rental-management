// All reports in one place, step 1 (DL-292, mock-up phase 4 "AI office: Reports"): every report
// the bots sent, as one list on the AI office page. The day's reports come with the page; the
// topic buttons filter them here, and a search reads all days from the server (newest 50). The
// server leaves out the topics the reader's rights do not open (Money needs the payments right,
// the Manager reads the Manager's own copy of the AI reviews).

import { type FormEvent, useState } from "react";

import { dayText } from "../shell/format";
import { Icon } from "../shell/icons";
import { Chip, type Tone } from "../shell/ui";
import type { Language } from "../signInText";
import {
  type AiOfficeApi,
  AiOfficeForbiddenError,
  REPORT_TOPICS,
  type ReportItem,
  type ReportTopic,
  type ReportsPage,
} from "./aiOfficeClient";
import { aot } from "./text";

const SEARCH_MIN = 2;
const SEARCH_MAX = 100;
/** A search shows the newest 50 (the server's limit). */
const SEARCH_LIMIT = 50;

/** Each topic has its own colour on its label (phase 4 design note). */
const TONE: Record<ReportTopic, Tone> = {
  DAILY: "info",
  URGENT: "err",
  MONEY: "ok",
  TASKS: "warn",
  AI_STAFF: "neutral",
};

/** The words in the reader's language, or the other one when only that exists. */
export function reportBody(language: Language, item: ReportItem): string {
  return (
    (language === "km"
      ? (item.body_km ?? item.body_en)
      : (item.body_en ?? item.body_km)) ?? ""
  );
}

/** The number of reports of all topics on the day. */
export function reportsTotal(page: ReportsPage | null): number {
  if (page === null) return 0;
  return REPORT_TOPICS.reduce(
    (sum, topic) => sum + (page.counts[topic] ?? 0),
    0,
  );
}

/** One report: its time, topic and first line, opened for the rest (also on the AI Manager's
 *  Today tab, DL-368). */
export function Report({
  language,
  item,
  withDay,
}: {
  language: Language;
  item: ReportItem;
  withDay: boolean;
}) {
  const body = reportBody(language, item);
  const [title = ""] = body.split("\n");
  return (
    <details className="ao-rep" data-report={item.id}>
      <summary>
        <span className="ui-num ao-rep-time">
          {withDay ? `${dayText(item.day)} · ${item.time}` : item.time}
        </span>
        <Chip tone={TONE[item.topic]}>{aot(language, `rp_${item.topic}`)}</Chip>
        <span className="ao-rep-title">{title}</span>
      </summary>
      <div className="ao-rep-body">{body}</div>
    </details>
  );
}

export function ReportsList({
  api,
  language,
  propertyId,
  page,
  onRetry,
}: {
  api: AiOfficeApi;
  language: Language;
  propertyId: string;
  /** The day's reports (null when they could not be read). */
  page: ReportsPage | null;
  onRetry: () => void;
}) {
  const [topic, setTopic] = useState<ReportTopic | null>(null);
  const [text, setText] = useState("");
  const [found, setFound] = useState<ReportsPage | null>(null);
  const [state, setState] = useState<
    "idle" | "searching" | "short" | "failed" | "forbidden"
  >("idle");

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const words = text.trim();
    if (words.length < SEARCH_MIN) {
      setState("short");
      return;
    }
    setState("searching");
    try {
      setFound(
        await api.reports(propertyId, {
          day: null,
          topic: null,
          search: words,
        }),
      );
      setState("idle");
    } catch (error) {
      setFound(null);
      setState(
        error instanceof AiOfficeForbiddenError ? "forbidden" : "failed",
      );
    }
  }

  function clear() {
    setText("");
    setFound(null);
    setState("idle");
  }

  const searching = found !== null;
  const items = searching
    ? found.items
    : (page?.items ?? []).filter(
        (item) => topic === null || item.topic === topic,
      );
  const topics = REPORT_TOPICS.filter(
    (each) => (page?.counts[each] ?? 0) > 0 || each === topic,
  );

  return (
    <section aria-labelledby="ao-rp" className="ui-card pad0">
      <div className="ui-chead pad">
        <h2 id="ao-rp">{aot(language, "rp_title")}</h2>
        <form
          className="ui-filters ao-rp-search"
          onSubmit={(event) => void search(event)}
          role="search"
        >
          <label className="ui-sr" htmlFor="ao-rp-q">
            {aot(language, "rp_search")}
          </label>
          <input
            className="ui-search"
            id="ao-rp-q"
            maxLength={SEARCH_MAX}
            onChange={(event) => {
              setText(event.currentTarget.value);
              // Clearing the box goes back to the day (phase 4 design note).
              if (event.currentTarget.value === "") clear();
            }}
            placeholder={aot(language, "rp_search_hint")}
            type="search"
            value={text}
          />
          <button
            className="ui-btn"
            disabled={state === "searching"}
            type="submit"
          >
            <Icon name="search" />
            {aot(language, "rp_search_button")}
          </button>
          {searching && (
            <button className="ui-btn link" onClick={clear} type="button">
              {aot(language, "rp_clear")}
            </button>
          )}
        </form>
      </div>

      {state !== "idle" && (
        <p
          className={`ao-rp-line${state === "searching" ? "" : " ao-rp-warn"}`}
          role="status"
        >
          {aot(
            language,
            state === "searching"
              ? "rp_searching"
              : state === "short"
                ? "rp_short"
                : state === "forbidden"
                  ? "ao_forbidden"
                  : "rp_search_failed",
          )}
        </p>
      )}

      {searching ? (
        <p className="ao-rp-line" role="status">
          {aot(
            language,
            found.items.length >= SEARCH_LIMIT ? "rp_found_max" : "rp_found",
            found.items.length,
            found.search ?? "",
          )}
        </p>
      ) : page === null ? (
        <div className="ui-notice warn ao-rp-line" role="status">
          <Icon name="alert" />
          <p>{aot(language, "rp_failed")}</p>
          <button className="ui-btn" onClick={onRetry} type="button">
            {aot(language, "ao_retry")}
          </button>
        </div>
      ) : (
        topics.length > 0 && (
          <div
            aria-label={aot(language, "rp_topics")}
            className="ui-seg ao-rp-topics"
            role="group"
          >
            <button
              aria-pressed={topic === null}
              onClick={() => {
                setTopic(null);
              }}
              type="button"
            >
              {aot(language, "rp_all")}{" "}
              <span className="ui-count">{reportsTotal(page)}</span>
            </button>
            {topics.map((each) => (
              <button
                aria-pressed={topic === each}
                key={each}
                onClick={() => {
                  setTopic(each);
                }}
                type="button"
              >
                {aot(language, `rp_${each}`)}{" "}
                <span className="ui-count">{page.counts[each] ?? 0}</span>
              </button>
            ))}
          </div>
        )
      )}

      {(searching || page !== null) &&
        (items.length === 0 ? (
          <p className="ui-empty">
            {aot(language, searching ? "rp_none_found" : "rp_none")}
          </p>
        ) : (
          <div className="ao-reps">
            {items.map((item) => (
              <Report
                item={item}
                key={item.id}
                language={language}
                withDay={searching}
              />
            ))}
          </div>
        ))}
      <p className="ui-sub2 ao-rp-note">{aot(language, "rp_note")}</p>
    </section>
  );
}
