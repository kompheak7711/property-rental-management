// Tenant helper step 6 (DL-274, mock-up phase 4 "Administration · Tenant helper history"): every
// AI chat, newest first, read only, for the Owner and the Manager (tenant_helper.history), with
// the marks: the Problem report it filled (and whether the tenant tapped Send), "Passed to the
// office" with the reason, the limit. A filter by Unit. AI staff design PR 5 (DL-369): the
// Chats tab of the Tenant helper's page shows one card for each tenant's chat of a day, the
// tenant on the left and the AI on the right, and a hand-over as a dashed box; no table.

import { useCallback, useEffect, useState } from "react";

import {
  bubble,
  type Bubble,
  type Chat,
  ChatList,
  dayOf,
  groupBy,
  type Mark,
  questionChat,
  timeOf,
} from "../aistaff/ChatCards";
import { ast } from "../aistaff/text";
import { Icon } from "../shell/icons";
import type { Language } from "../signInText";
import {
  type HelperMessage,
  type HelperUnit,
  type TenantHelperApi,
  TenantHelperForbiddenError,
} from "./tenantHelperClient";
import { type HelperTextKey, tht } from "./text";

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

/** The marks of one row, as [tone, words]. A hand-over has its own box (handText). */
export function helperMarks(language: Language, row: HelperRow): Mark[] {
  const marks: Mark[] = [];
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
  if (row.reply?.kind === "LIMIT" || row.message.kind === "LIMIT") {
    marks.push(["warn", tht(language, "m_limit")]);
  }
  return marks;
}

/** The dashed box of a hand-over: when, why and the AI's summary for staff. */
function handText(language: Language, item: HelperMessage): string | null {
  if (item.kind !== "HANDOFF") return null;
  const parts = [ast(language, "hand_office", timeOf(item.occurred_at))];
  if (item.reason !== null) {
    parts.push(
      ast(
        language,
        "hand_why",
        tht(language, `r_${item.reason}` as HelperTextKey),
      ),
    );
  }
  if (item.summary) parts.push(ast(language, "hand_summary", item.summary));
  return parts.join(" ");
}

function aiBubble(
  language: Language,
  item: HelperMessage,
  marks: readonly Mark[],
): Bubble {
  const hand = handText(language, item);
  return bubble({
    id: item.id,
    side: "ai",
    text: item.body,
    time: timeOf(item.occurred_at),
    cost: item.cost,
    note:
      hand === null && item.summary
        ? tht(language, "ai_summary", item.summary)
        : null,
    marks,
    hand,
  });
}

/** One card for the chat of a tenant in a Unit on a day, newest chat first. */
export function helperChats(
  language: Language,
  items: readonly HelperMessage[],
): Chat[] {
  return groupBy(
    helperRows(items),
    (row) =>
      `${dayOf(row.message.occurred_at)}|${row.message.unit_number}|${row.message.tenant_name}`,
  ).map((group) =>
    questionChat(language, group.key, group.items, {
      title: (first) => `${first.tenant_name} · ${first.unit_number}`,
      who: ast(language, "who_tenant"),
      passed: ast(language, "chat_passed_office"),
      limit: tht(language, "m_limit"),
      marks: (row) => helperMarks(language, row),
      aiBubble: (item, marks) => aiBubble(language, item, marks),
    }),
  );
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

  const chats = helperChats(language, items);
  return (
    <>
      {/* The one line of the Chats tab. The page header is the AI staff page's (AiStaffPage). */}
      <div>{tht(language, "hh_sub")}</div>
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
      {state === "ready" && chats.length === 0 && (
        <p className="ui-muted">
          {tht(language, unit === "" ? "hh_none" : "hh_none_unit")}
        </p>
      )}
      {state === "ready" && chats.length > 0 && (
        <ChatList chats={chats} id="helper-chats" language={language} />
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
