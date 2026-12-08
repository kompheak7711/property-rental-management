// Accountant AI step 6 (DL-281, mock-up phase 4 "Administration · Accountant AI history"): every
// bill reading, night check and month note of the last 12 months, newest first, read only, for
// the Owner (accountant_ai.manage). A filter by job. The month note's words stay on the
// Financial statements. AI staff design PR 5 (DL-369, mock-up "Accountant AI: Work log"): the
// Work log tab shows one card for each job under a heading for its day: the job, the time and
// for whom, the cost, what the AI did and the result; no table.

import { useCallback, useEffect, useState } from "react";

import { aot } from "../aioffice/text";
import { dayOf, DayGroups, timeOf } from "../aistaff/ChatCards";
import { ast } from "../aistaff/text";
import { monthLabel } from "../ledger/text";
import { usdFromCents } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { Chip, type Tone } from "../shell/ui";
import type { Language } from "../signInText";
import {
  type AccountantAiApi,
  AccountantAiForbiddenError,
  type AccountantAiHistoryItem,
  type AccountantAiJob,
  JOBS,
} from "./accountantAiClient";
import { aat, hasAccountantText } from "./text";

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function words(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** The bill total as read: dollars, or whole riel. */
function amountText(
  language: Language,
  details: Record<string, unknown>,
): string | null {
  const total = details.total_minor;
  if (typeof total !== "number" || !Number.isFinite(total)) return null;
  if (details.currency === "KHR") {
    return aat(language, "rb_riel", total.toLocaleString("en-US"));
  }
  return usdFromCents(total);
}

function readWhy(language: Language, why: string | null): string {
  const key = `rb_why_${why ?? "OTHER"}`;
  return aat(language, hasAccountantText(key) ? key : "rb_why_OTHER");
}

/** What the AI did, in plain words. */
export function didText(
  language: Language,
  item: AccountantAiHistoryItem,
): string {
  const details = item.details;
  if (item.job === "READ_BILL") {
    if (item.status === "DONE") {
      const supplier = words(details.supplier);
      const fields = count(details.fields);
      const read =
        supplier === null
          ? aat(language, "rb_read", fields)
          : aat(language, "rb_read_from", fields, supplier);
      const amount = amountText(language, details);
      return amount === null ? read : `${read}, ${amount}`;
    }
    if (item.status === "UNREADABLE") {
      return aat(language, "rb_unreadable", readWhy(language, item.why));
    }
    if (item.status === "LIMIT") return aat(language, "rb_limit");
    if (item.status === "OFF") return aat(language, "rb_off");
    if (item.status === "FAILED") return aat(language, "rb_failed");
    return aat(language, "rb_reading");
  }
  if (item.job === "BOOKS_CHECK") {
    return aat(
      language,
      "bc_did",
      count(details.fix),
      count(details.check),
      count(details.info),
    );
  }
  const month =
    typeof details.month === "string"
      ? monthLabel(language, details.month)
      : "";
  const tryNo = count(details.try_no);
  return typeof details.words === "number"
    ? aat(language, "mn_did_words", month, tryNo, details.words)
    : aat(language, "mn_did", month, tryNo);
}

/** The result: what became of the reading, the night check or the note. */
export function resultText(
  language: Language,
  item: AccountantAiHistoryItem,
): string {
  const details = item.details;
  if (item.job === "READ_BILL") {
    const record = words(details.record_number);
    if (record !== null) return aat(language, "rb_sent", record);
    return item.status === "DONE" ? aat(language, "rb_not_sent") : "–";
  }
  if (item.job === "BOOKS_CHECK") {
    if (item.status === "ASKING") return aat(language, "bc_asking");
    if (item.status === "NO_AI") {
      return aat(language, item.why === "LIMIT" ? "bc_limit" : "bc_off");
    }
    if (item.status === "FAILED") return aat(language, "bc_failed");
    const asked = count(details.asked);
    return asked > 0
      ? aat(language, "bc_reasons", count(details.reasons), asked)
      : aat(language, "bc_nothing");
  }
  if (item.status === "SHOWN") {
    return aat(language, "mn_shown", count(details.numbers_checked));
  }
  if (item.status === "STOPPED") {
    return item.why === "NUMBER"
      ? aat(language, "mn_wrong", words(details.wrong_number) ?? "—")
      : aat(language, "mn_long");
  }
  if (item.status === "NO_AI") {
    return aat(language, item.why === "LIMIT" ? "mn_limit" : "mn_off");
  }
  if (item.status === "FAILED") return aat(language, "mn_failed");
  return aat(language, "mn_writing");
}

const NEEDS_A_LOOK: ReadonlySet<string> = new Set([
  "UNREADABLE",
  "LIMIT",
  "OFF",
  "NO_AI",
  "STOPPED",
]);

/** The colour of the result: done, still running, needs a look, or failed. */
export function resultTone(item: AccountantAiHistoryItem): Tone {
  if (item.status === "FAILED") return "err";
  if (NEEDS_A_LOOK.has(item.status)) return "warn";
  if (item.job === "READ_BILL") {
    if (item.status !== "DONE") return "info";
    return words(item.details.record_number) === null ? "neutral" : "ok";
  }
  if (item.job === "BOOKS_CHECK")
    return item.status === "ASKING" ? "info" : "ok";
  return item.status === "SHOWN" ? "ok" : "info";
}

/** One reading, night check or month note of the Work log. */
export function JobCard({
  language,
  item,
}: {
  language: Language;
  item: AccountantAiHistoryItem;
}) {
  const job = aat(language, `job_${item.job}`);
  const time = timeOf(item.occurred_at);
  const who =
    item.who_name === null
      ? aat(language, "ah_app")
      : ast(language, "for_who", item.who_name);
  const result = resultText(language, item);
  const books = item.job === "BOOKS_CHECK";
  return (
    <article
      aria-label={`${job}, ${time}`}
      className="ui-card ais-job"
      data-job={item.job}
    >
      <div className="ais-job-top">
        <Chip tone="neutral">{job}</Chip>
        <span className="ui-small ui-muted">{`${time} · ${who}`}</span>
        <span className="ui-num ais-cost">{item.cost}</span>
      </div>
      <p>{didText(language, item)}</p>
      {(result !== "–" || books) && (
        <div className="ais-job-foot">
          {result !== "–" && <Chip tone={resultTone(item)}>{result}</Chip>}
          {books && (
            <a className="ui-btn" href={hashForPage("bookscheck")}>
              {aot(language, "nd_open_books")}
            </a>
          )}
        </div>
      )}
    </article>
  );
}

export function AccountantAiHistoryPage({
  api,
  language,
  propertyId,
  active,
}: {
  api: AccountantAiApi;
  language: Language;
  propertyId: string;
  active: boolean;
}) {
  const [items, setItems] = useState<AccountantAiHistoryItem[]>([]);
  const [job, setJob] = useState<AccountantAiJob | "">("");
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<
    "loading" | "ready" | "failed" | "forbidden"
  >("loading");

  const load = useCallback(
    async (before: string | null) => {
      if (before === null) setState("loading");
      try {
        const page = await api.history(propertyId, job || null, before);
        setItems((current) =>
          before === null ? page.items : [...current, ...page.items],
        );
        setNext(page.next_before);
        setState("ready");
      } catch (error) {
        setState(
          error instanceof AccountantAiForbiddenError ? "forbidden" : "failed",
        );
      }
    },
    [api, propertyId, job],
  );

  useEffect(() => {
    if (active && propertyId !== "") void load(null);
  }, [active, propertyId, load]);

  return (
    <>
      {/* The one line of the Chats tab. The page header is the AI staff page's (AiStaffPage). */}
      <div>{aat(language, "ah_sub")}</div>
      {state === "forbidden" && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{aat(language, "aa_forbidden")}</p>
        </div>
      )}
      {state === "failed" && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{aat(language, "aa_failed")}</p>
          <button
            className="ui-btn"
            onClick={() => void load(null)}
            type="button"
          >
            {aat(language, "aa_retry")}
          </button>
        </div>
      )}
      {state !== "forbidden" && (
        <div className="ui-filters">
          <label className="ui-sr" htmlFor="accountant-job">
            {aat(language, "ah_job")}
          </label>
          <select
            className="ui-sel"
            id="accountant-job"
            onChange={(event) => {
              const value = event.currentTarget.value;
              setJob(JOBS.find((found) => found === value) ?? "");
            }}
            value={job}
          >
            <option value="">{aat(language, "ah_all")}</option>
            {JOBS.map((found) => (
              <option key={found} value={found}>
                {aat(language, `job_${found}`)}
              </option>
            ))}
          </select>
        </div>
      )}
      {state === "loading" && (
        <p className="ui-muted" role="status">
          {aat(language, "aa_loading")}
        </p>
      )}
      {state === "ready" && items.length === 0 && (
        <p className="ui-muted">
          {aat(language, job === "" ? "ah_none" : "ah_none_job")}
        </p>
      )}
      {state === "ready" && items.length > 0 && (
        <DayGroups
          dayOfItem={(item) => dayOf(item.occurred_at)}
          id="accountant-log"
          items={items}
          keyOf={(item) => item.id}
          language={language}
          render={(item) => <JobCard item={item} language={language} />}
        />
      )}
      {state === "ready" && next !== null && (
        <button
          className="ui-btn"
          onClick={() => void load(next)}
          type="button"
        >
          {aat(language, "ah_more")}
        </button>
      )}
    </>
  );
}
