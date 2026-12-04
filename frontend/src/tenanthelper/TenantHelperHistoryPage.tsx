// Tenant helper step 6 (DL-274, mock-up phase 4 "Administration · Tenant helper history"): every
// AI chat, newest first, read only, for the Owner and the Manager (tenant_helper.history). A
// question shows the AI's reply beside it with the marks: the Problem report it filled (and
// whether the tenant tapped Send) and "Passed to office" with the reason. A filter by Unit.

import { useCallback, useEffect, useState } from "react";

import { Icon } from "../shell/icons";
import { PageHead } from "../shell/pageHead";
import { Chip, type Tone } from "../shell/ui";
import type { Language } from "../signInText";
import {
  type HelperMessage,
  type HelperUnit,
  type TenantHelperApi,
  TenantHelperForbiddenError,
} from "./tenantHelperClient";
import { type HelperTextKey, tht } from "./text";

const SHORT = 160;

function short(text: string): string {
  return text.length > SHORT ? `${text.slice(0, SHORT - 1)}…` : text;
}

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

export interface HelperRow {
  message: HelperMessage;
  reply: HelperMessage | null;
}

/** Questions with their reply beside them; a reply whose question is on the page is folded in. */
export function helperRows(items: readonly HelperMessage[]): HelperRow[] {
  const replies = new Map<string, HelperMessage>();
  for (const item of items) {
    if (item.reply_to !== null && !replies.has(item.reply_to)) {
      replies.set(item.reply_to, item);
    }
  }
  const asked = new Set(items.map((item) => item.id));
  return items
    .filter((item) => item.reply_to === null || !asked.has(item.reply_to))
    .map((item) => ({ message: item, reply: replies.get(item.id) ?? null }));
}

/** The marks of one row, as [tone, words]. */
export function helperMarks(
  language: Language,
  row: HelperRow,
): [Tone, string][] {
  const marks: [Tone, string][] = [];
  const report = row.message.report;
  if (report !== null) {
    marks.push(["ok", tht(language, "m_filled")]);
    if (report.sent) {
      marks.push(["ok", tht(language, "m_sent", report.report_number ?? "")]);
    } else if (report.expired) {
      marks.push(["warn", tht(language, "m_not_sent")]);
    } else {
      marks.push(["info", tht(language, "m_waiting_send")]);
    }
    if (report.urgent) marks.push(["err", tht(language, "m_urgent")]);
  }
  const handoff = [row.message, row.reply].find(
    (item) => item !== null && item.kind === "HANDOFF",
  );
  if (handoff?.reason) {
    marks.push([
      "info",
      tht(
        language,
        "m_passed",
        tht(language, `r_${handoff.reason}` as HelperTextKey),
      ),
    ]);
  }
  if (row.reply?.kind === "LIMIT" || row.message.kind === "LIMIT") {
    marks.push(["warn", tht(language, "m_limit")]);
  }
  return marks;
}

export function TenantHelperHistoryPage({
  api,
  language,
  propertyId,
  active,
}: {
  api: TenantHelperApi;
  language: Language;
  propertyId: string;
  active: boolean;
}) {
  const [items, setItems] = useState<HelperMessage[]>([]);
  const [units, setUnits] = useState<HelperUnit[]>([]);
  const [unit, setUnit] = useState("");
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<
    "loading" | "ready" | "failed" | "forbidden"
  >("loading");

  const load = useCallback(
    async (before: string | null) => {
      if (before === null) setState("loading");
      try {
        const page = await api.history(propertyId, unit || null, before);
        setItems((current) =>
          before === null ? page.items : [...current, ...page.items],
        );
        setUnits(page.units);
        setNext(page.next_before);
        setState("ready");
      } catch (error) {
        setState(
          error instanceof TenantHelperForbiddenError ? "forbidden" : "failed",
        );
      }
    },
    [api, propertyId, unit],
  );

  useEffect(() => {
    if (active && propertyId !== "") void load(null);
  }, [active, propertyId, load]);

  const rows = helperRows(items);
  return (
    <>
      <PageHead active={active} sub={tht(language, "hh_sub")} />
      {state === "forbidden" && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{tht(language, "th_forbidden")}</p>
        </div>
      )}
      {state === "failed" && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{tht(language, "th_failed")}</p>
          <button
            className="ui-btn"
            onClick={() => void load(null)}
            type="button"
          >
            {tht(language, "th_retry")}
          </button>
        </div>
      )}
      {state !== "forbidden" && (
        <div className="ui-filters">
          <label className="ui-sr" htmlFor="helper-unit">
            {tht(language, "hh_unit")}
          </label>
          <select
            className="ui-sel"
            id="helper-unit"
            onChange={(event) => {
              setUnit(event.currentTarget.value);
            }}
            value={unit}
          >
            <option value="">{tht(language, "hh_all_units")}</option>
            {units.map((found) => (
              <option key={found.unit_id} value={found.unit_id}>
                {found.unit_number}
              </option>
            ))}
          </select>
        </div>
      )}
      {state === "loading" && (
        <p className="ui-muted" role="status">
          {tht(language, "th_loading")}
        </p>
      )}
      {state === "ready" && rows.length === 0 && (
        <p className="ui-muted">
          {tht(language, unit === "" ? "hh_none" : "hh_none_unit")}
        </p>
      )}
      {state === "ready" && rows.length > 0 && (
        <div className="ui-card pad0">
          <div className="ui-tablewrap">
            <table className="ui-table ui-helperlist">
              <thead>
                <tr>
                  <th scope="col">{tht(language, "hh_when")}</th>
                  <th scope="col">{tht(language, "hh_unit")}</th>
                  <th className="ui-wide" scope="col">
                    {tht(language, "hh_tenant")}
                  </th>
                  <th scope="col">{tht(language, "hh_question")}</th>
                  <th scope="col">{tht(language, "hh_answer")}</th>
                  <th scope="col">{tht(language, "hh_marks")}</th>
                  <th className="ui-num" scope="col">
                    {tht(language, "hh_cost")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const marks = helperMarks(language, row);
                  return (
                    <tr key={row.message.id}>
                      <td className="num">
                        {whenText(row.message.occurred_at)}
                      </td>
                      <td className="ui-num">
                        {row.message.unit_number}
                        <span className="ui-sub2 ui-phone">
                          {row.message.tenant_name}
                        </span>
                      </td>
                      <td className="ui-wide">{row.message.tenant_name}</td>
                      <td className="wrap">{short(row.message.body)}</td>
                      <td className="wrap">
                        {row.reply !== null
                          ? short(row.reply.body)
                          : row.message.kind === "QUESTION"
                            ? tht(language, "hh_no_answer")
                            : "–"}
                        {(row.reply?.summary ?? row.message.summary) && (
                          <span className="ui-sub2">
                            {tht(
                              language,
                              "ai_summary",
                              row.reply?.summary ?? row.message.summary ?? "",
                            )}
                          </span>
                        )}
                      </td>
                      <td className="ui-marks">
                        {marks.length === 0
                          ? "–"
                          : marks.map(([tone, words]) => (
                              <Chip key={words} tone={tone}>
                                {words}
                              </Chip>
                            ))}
                      </td>
                      <td className="ui-num num">
                        {row.reply !== null ? row.reply.cost : row.message.cost}
                      </td>
                    </tr>
                  );
                })}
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
          {tht(language, "hh_more")}
        </button>
      )}
    </>
  );
}
