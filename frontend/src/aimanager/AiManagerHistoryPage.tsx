// AI Manager step 3 (DL-263, mock-up phase 4 "Administration · AI Manager history"): every
// message to and from the bot, newest first, read only. A question shows its AI answer; the
// app's own messages (morning report, warnings) say the app sent them. AI staff design PR 5
// (DL-369): the Chats tab of the AI Manager's page shows one card for each Telegram chat (the
// Owner's, the Manager's) of a day, the person on the left and the AI on the right; no table.

import { useCallback, useEffect, useState } from "react";

import {
  bubble,
  type Bubble,
  type Chat,
  ChatList,
  dayOf,
  groupBy,
  timeOf,
} from "../aistaff/ChatCards";
import { ast } from "../aistaff/text";
import { Icon } from "../shell/icons";
import type { Language } from "../signInText";
import {
  type AiManagerApi,
  AiManagerForbiddenError,
  type AiMessage,
  type AiMessageKind,
} from "./aiManagerClient";
import { type AiTextKey, ait } from "./text";

/** The messages the app sends by itself, not as the answer to a question. */
const FROM_APP: ReadonlySet<AiMessageKind> = new Set([
  "MORNING_REPORT",
  "DAY_REVIEW",
  "SUGGESTION",
  "TASK_NOTE",
  "HANDOVER",
  "FAQ_SUGGESTION",
  "WARNING",
  "HELLO",
]);

/** Questions with their answer beside them; an answer whose question is on the page is folded in. */
export function historyRows(
  items: readonly AiMessage[],
): { message: AiMessage; answer: AiMessage | null }[] {
  const answers = new Map<string, AiMessage>();
  for (const item of items) {
    if (item.reply_to !== null && !answers.has(item.reply_to)) {
      answers.set(item.reply_to, item);
    }
  }
  const asked = new Set(items.map((item) => item.id));
  return items
    .filter((item) => item.reply_to === null || !asked.has(item.reply_to))
    .map((item) => ({ message: item, answer: answers.get(item.id) ?? null }));
}

function aiBubble(language: Language, item: AiMessage): Bubble {
  // A blocked message is the app's note of a message from someone it does not know.
  const blocked = item.kind === "BLOCKED";
  return bubble({
    id: item.id,
    side: "ai",
    text: item.body,
    ai: !blocked,
    who: FROM_APP.has(item.kind) ? ast(language, "chat_app") : null,
    time: timeOf(item.occurred_at),
    cost: blocked ? null : item.cost,
    label:
      item.kind === "ANSWER"
        ? null
        : ait(language, `k_${item.kind}` as AiTextKey),
  });
}

/** One card for each Telegram chat (the Owner's, the Manager's) of a day, newest first, its
 *  messages in the order they were sent. */
export function managerChats(
  language: Language,
  items: readonly AiMessage[],
): Chat[] {
  return groupBy(
    historyRows(items),
    (row) => `${dayOf(row.message.occurred_at)}|${row.message.chat_role}`,
  ).map((group) => {
    const rows = [...group.items].reverse();
    const bubbles: Bubble[] = [];
    for (const { message, answer } of rows) {
      if (message.kind !== "QUESTION") {
        bubbles.push(aiBubble(language, message));
        continue;
      }
      const who = ast(
        language,
        message.chat_role === "MANAGER" ? "who_manager" : "who_owner",
      );
      bubbles.push(
        bubble({
          id: message.id,
          side: "person",
          text: message.body,
          who,
          time: timeOf(message.occurred_at),
          note: answer === null ? ast(language, "chat_no_answer") : null,
        }),
      );
      if (answer !== null) bubbles.push(aiBubble(language, answer));
    }
    const first = rows[0]?.message;
    return {
      id: group.key,
      day: first === undefined ? "" : dayOf(first.occurred_at),
      title: ast(
        language,
        first?.chat_role === "MANAGER" ? "chat_manager" : "chat_owner",
      ),
      when: first === undefined ? "" : timeOf(first.occurred_at),
      head: null,
      bubbles,
    };
  });
}

export function AiManagerHistoryPage({
  api,
  language,
  propertyId,
  active,
}: {
  api: AiManagerApi;
  language: Language;
  propertyId: string;
  active: boolean;
}) {
  const [items, setItems] = useState<AiMessage[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<
    "loading" | "ready" | "failed" | "forbidden"
  >("loading");

  const load = useCallback(
    async (before: string | null) => {
      if (before === null) setState("loading");
      try {
        const page = await api.history(propertyId, before);
        setItems((current) =>
          before === null ? page.items : [...current, ...page.items],
        );
        setNext(page.next_before);
        setState("ready");
      } catch (error) {
        setState(
          error instanceof AiManagerForbiddenError ? "forbidden" : "failed",
        );
      }
    },
    [api, propertyId],
  );

  useEffect(() => {
    if (active && propertyId !== "") void load(null);
  }, [active, propertyId, load]);

  const chats = managerChats(language, items);
  return (
    <>
      {/* The one line of the Chats tab. The page header is the AI staff page's (AiStaffPage). */}
      <div>{ait(language, "ah_sub")}</div>
      {state === "forbidden" && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{ait(language, "ai_forbidden")}</p>
        </div>
      )}
      {state === "failed" && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{ait(language, "ai_failed")}</p>
          <button
            className="ui-btn"
            onClick={() => void load(null)}
            type="button"
          >
            {ait(language, "ai_retry")}
          </button>
        </div>
      )}
      {state === "loading" && (
        <p className="ui-muted" role="status">
          {ait(language, "ai_loading")}
        </p>
      )}
      {state === "ready" && chats.length === 0 && (
        <p className="ui-muted">{ait(language, "ah_none")}</p>
      )}
      {state === "ready" && chats.length > 0 && (
        <ChatList chats={chats} id="manager-chats" language={language} />
      )}
      {state === "ready" && next !== null && (
        <button
          className="ui-btn"
          onClick={() => void load(next)}
          type="button"
        >
          {ait(language, "ah_more")}
        </button>
      )}
    </>
  );
}
