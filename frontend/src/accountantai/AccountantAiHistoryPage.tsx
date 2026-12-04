// Accountant AI step 6 (DL-281, mock-up phase 4 "Administration · Accountant AI history"): every
// bill reading, night check and month note of the last 12 months, newest first, read only, for
// the Owner (accountant_ai.manage). Columns: Date and time, Job, Who, What the AI did, Result,
// Cost. A filter by job. The month note's words stay on the Financial statements.

import { useCallback, useEffect, useState } from "react";

import { monthLabel } from "../ledger/text";
import { usdFromCents } from "../shell/format";
import { Icon } from "../shell/icons";
import { PageHead } from "../shell/pageHead";
import type { Language } from "../signInText";
import {
  type AccountantAiApi,
  AccountantAiForbiddenError,
  type AccountantAiHistoryItem,
  type AccountantAiJob,
  JOBS,
} from "./accountantAiClient";
import { aat, hasAccountantText } from "./text";

function whenText(iso: string): string {
  const moment = new Date(iso);
  if (Number.isNaN(moment.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Phnom_Penh",
  }).format(moment);
}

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
      <PageHead active={active} sub={aat(language, "ah_sub")} />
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
        <div className="ui-card pad0">
          <div className="ui-tablewrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th scope="col">{aat(language, "ah_when")}</th>
                  <th scope="col">{aat(language, "ah_job")}</th>
                  <th scope="col">{aat(language, "ah_who")}</th>
                  <th scope="col">{aat(language, "ah_did")}</th>
                  <th scope="col">{aat(language, "ah_result")}</th>
                  <th className="ui-num" scope="col">
                    {aat(language, "ah_cost")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td className="num">{whenText(item.occurred_at)}</td>
                    <td>{aat(language, `job_${item.job}`)}</td>
                    <td>{item.who_name ?? aat(language, "ah_app")}</td>
                    <td className="wrap">{didText(language, item)}</td>
                    <td className="wrap">{resultText(language, item)}</td>
                    <td className="ui-num num">{item.cost}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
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
