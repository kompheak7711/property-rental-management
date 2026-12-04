// Front desk AI step 6 (DL-280, mock-up phase 4 "Administration · Front desk AI history"): every
// Front desk AI chat, newest first, read only, for the Owner and the Manager
// (front_desk_ai.history). A question shows the AI's reply beside it with the marks: "Passed to
// front desk" with the reason, the visit request it filled, the photos it sent, the limit. A
// filter by language (Khmer, English, Chinese, Korean).

import { useCallback, useEffect, useState } from "react";

import { Icon } from "../shell/icons";
import { PageHead } from "../shell/pageHead";
import { Chip, type Tone } from "../shell/ui";
import type { Language } from "../signInText";
import {
  DESK_LANGUAGES,
  type DeskLanguage,
  type DeskMessage,
  type FrontDeskAiApi,
  FrontDeskForbiddenError,
} from "./frontDeskAiClient";
import { fdt } from "./text";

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

export interface DeskRow {
  message: DeskMessage;
  reply: DeskMessage | null;
}

/** Questions with their reply beside them; a reply whose question is on the page is folded in. */
export function deskRows(items: readonly DeskMessage[]): DeskRow[] {
  const replies = new Map<string, DeskMessage>();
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
export function deskMarks(language: Language, row: DeskRow): [Tone, string][] {
  const marks: [Tone, string][] = [];
  const both = [row.message, row.reply].filter(
    (item): item is DeskMessage => item !== null,
  );
  const tools = new Set(both.flatMap((item) => item.tools_used));
  if (tools.has("fill_request")) marks.push(["ok", fdt(language, "m_request")]);
  if (tools.has("send_photos")) marks.push(["ok", fdt(language, "m_photos")]);
  const handoff = both.find((item) => item.kind === "HANDOFF");
  if (handoff?.reason) {
    marks.push([
      "info",
      fdt(language, "m_passed", fdt(language, `r_${handoff.reason}`)),
    ]);
  }
  if (both.some((item) => item.kind === "LIMIT")) {
    marks.push(["warn", fdt(language, "m_limit")]);
  }
  return marks;
}

export function FrontDeskAiHistoryPage({
  api,
  language,
  propertyId,
  active,
}: {
  api: FrontDeskAiApi;
  language: Language;
  propertyId: string;
  active: boolean;
}) {
  const [items, setItems] = useState<DeskMessage[]>([]);
  const [chatLanguage, setChatLanguage] = useState<DeskLanguage | "">("");
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<
    "loading" | "ready" | "failed" | "forbidden"
  >("loading");

  const load = useCallback(
    async (before: string | null) => {
      if (before === null) setState("loading");
      try {
        const page = await api.history(
          propertyId,
          chatLanguage || null,
          before,
        );
        setItems((current) =>
          before === null ? page.items : [...current, ...page.items],
        );
        setNext(page.next_before);
        setState("ready");
      } catch (error) {
        setState(
          error instanceof FrontDeskForbiddenError ? "forbidden" : "failed",
        );
      }
    },
    [api, propertyId, chatLanguage],
  );

  useEffect(() => {
    if (active && propertyId !== "") void load(null);
  }, [active, propertyId, load]);

  const rows = deskRows(items);
  return (
    <>
      <PageHead active={active} sub={fdt(language, "dh_sub")} />
      {state === "forbidden" && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{fdt(language, "fd_forbidden")}</p>
        </div>
      )}
      {state === "failed" && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{fdt(language, "fd_failed")}</p>
          <button
            className="ui-btn"
            onClick={() => void load(null)}
            type="button"
          >
            {fdt(language, "fd_retry")}
          </button>
        </div>
      )}
      {state !== "forbidden" && (
        <div className="ui-filters">
          <label className="ui-sr" htmlFor="desk-language">
            {fdt(language, "dh_language")}
          </label>
          <select
            className="ui-sel"
            id="desk-language"
            onChange={(event) => {
              setChatLanguage(event.currentTarget.value as DeskLanguage | "");
            }}
            value={chatLanguage}
          >
            <option value="">{fdt(language, "dh_all")}</option>
            {DESK_LANGUAGES.map((code) => (
              <option key={code} value={code}>
                {fdt(language, `lang_${code}`)}
              </option>
            ))}
          </select>
        </div>
      )}
      {state === "loading" && (
        <p className="ui-muted" role="status">
          {fdt(language, "fd_loading")}
        </p>
      )}
      {state === "ready" && rows.length === 0 && (
        <p className="ui-muted">
          {fdt(language, chatLanguage === "" ? "dh_none" : "dh_none_lang")}
        </p>
      )}
      {state === "ready" && rows.length > 0 && (
        <div className="ui-card pad0">
          <div className="ui-tablewrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th scope="col">{fdt(language, "dh_when")}</th>
                  <th scope="col">{fdt(language, "dh_person")}</th>
                  <th scope="col">{fdt(language, "dh_question")}</th>
                  <th scope="col">{fdt(language, "dh_answer")}</th>
                  <th scope="col">{fdt(language, "dh_marks")}</th>
                  <th className="ui-num" scope="col">
                    {fdt(language, "dh_cost")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const marks = deskMarks(language, row);
                  const chat = row.message.language;
                  return (
                    <tr key={row.message.id}>
                      <td className="num">
                        {whenText(row.message.occurred_at)}
                      </td>
                      <td>
                        {row.message.sender_name || "–"}
                        {chat !== null && (
                          <span className="ui-sub2">
                            {fdt(language, `lang_${chat}`)}
                          </span>
                        )}
                      </td>
                      <td className="wrap">{short(row.message.body)}</td>
                      <td className="wrap">
                        {row.reply !== null
                          ? short(row.reply.body)
                          : row.message.kind === "QUESTION"
                            ? fdt(language, "dh_no_answer")
                            : "–"}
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
          {fdt(language, "dh_more")}
        </button>
      )}
    </>
  );
}
