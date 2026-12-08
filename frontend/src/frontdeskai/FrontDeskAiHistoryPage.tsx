// Front desk AI step 6 (DL-280, mock-up phase 4 "Administration · Front desk AI history"): every
// Front desk AI chat, newest first, read only, for the Owner and the Manager
// (front_desk_ai.history), with the marks: the visit request it filled, the photos it sent, the
// limit, and "Passed to the front desk" with the reason. A filter by language (Khmer, English,
// Chinese, Korean). AI staff design PR 5 (DL-369, mock-up "Front desk AI: Chats"): one card for
// each person's chat of a day, the customer on the left and the AI on the right, and a hand-over
// as a dashed box; no table.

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
  DESK_LANGUAGES,
  type DeskLanguage,
  type DeskMessage,
  type FrontDeskAiApi,
  FrontDeskForbiddenError,
} from "./frontDeskAiClient";
import { fdt } from "./text";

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

/** The marks of one row, as [tone, words]. A hand-over has its own box (handText). */
export function deskMarks(language: Language, row: DeskRow): Mark[] {
  const marks: Mark[] = [];
  const both = [row.message, row.reply].filter(
    (item): item is DeskMessage => item !== null,
  );
  const tools = new Set(both.flatMap((item) => item.tools_used));
  if (tools.has("fill_request")) marks.push(["ok", fdt(language, "m_request")]);
  if (tools.has("send_photos")) marks.push(["ok", fdt(language, "m_photos")]);
  if (both.some((item) => item.kind === "LIMIT")) {
    marks.push(["warn", fdt(language, "m_limit")]);
  }
  return marks;
}

/** The dashed box of a hand-over: when and why. */
function handText(language: Language, item: DeskMessage): string | null {
  if (item.kind !== "HANDOFF") return null;
  const parts = [ast(language, "hand_desk", timeOf(item.occurred_at))];
  if (item.reason !== null) {
    parts.push(ast(language, "hand_why", fdt(language, `r_${item.reason}`)));
  }
  return parts.join(" ");
}

function aiBubble(
  language: Language,
  item: DeskMessage,
  marks: readonly Mark[],
): Bubble {
  return bubble({
    id: item.id,
    side: "ai",
    text: item.body,
    time: timeOf(item.occurred_at),
    cost: item.cost,
    marks,
    hand: handText(language, item),
  });
}

/** One card for the chat of a person on a day, newest chat first. */
export function deskChats(
  language: Language,
  items: readonly DeskMessage[],
): Chat[] {
  return groupBy(
    deskRows(items),
    (row) =>
      `${dayOf(row.message.occurred_at)}|${row.message.sender_name}|${row.message.language ?? ""}`,
  ).map((group) =>
    questionChat(language, group.key, group.items, {
      title: (first) => {
        const name = first.sender_name === "" ? "–" : first.sender_name;
        return first.language === null
          ? name
          : `${name} · ${fdt(language, `lang_${first.language}`)}`;
      },
      who: ast(language, "who_customer"),
      passed: ast(language, "chat_passed_desk"),
      limit: fdt(language, "m_limit"),
      marks: (row) => deskMarks(language, row),
      aiBubble: (item, marks) => aiBubble(language, item, marks),
    }),
  );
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

  const chats = deskChats(language, items);
  return (
    <>
      {/* The one line of the Chats tab. The page header is the AI staff page's (AiStaffPage). */}
      <div>{fdt(language, "dh_sub")}</div>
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
      {state === "ready" && chats.length === 0 && (
        <p className="ui-muted">
          {fdt(language, chatLanguage === "" ? "dh_none" : "dh_none_lang")}
        </p>
      )}
      {state === "ready" && chats.length > 0 && (
        <ChatList chats={chats} id="desk-chats" language={language} />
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
