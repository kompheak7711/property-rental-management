// AI Manager step 3 (DL-263, mock-up phase 4 "Administration · AI Manager history"): every
// message to and from the bot, newest first, read only, Owner only. A question shows its AI
// answer beside it; the app's own messages (morning report, warnings) say they cost nothing.

import { useCallback, useEffect, useState } from "react";

import { Icon } from "../shell/icons";
import { PageHead } from "../shell/pageHead";
import type { Language } from "../signInText";
import {
  type AiManagerApi,
  AiManagerForbiddenError,
  type AiMessage,
} from "./aiManagerClient";
import { type AiTextKey, ait } from "./text";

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

  const rows = historyRows(items);
  return (
    <>
      <PageHead active={active} sub={ait(language, "ah_sub")} />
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
      {state === "ready" && rows.length === 0 && (
        <p className="ui-muted">{ait(language, "ah_none")}</p>
      )}
      {state === "ready" && rows.length > 0 && (
        <div className="ui-card pad0">
          <div className="ui-tablewrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th scope="col">{ait(language, "ah_when")}</th>
                  <th scope="col">{ait(language, "ah_type")}</th>
                  <th scope="col">{ait(language, "ah_message")}</th>
                  <th scope="col">{ait(language, "ah_answer")}</th>
                  <th className="ui-num" scope="col">
                    {ait(language, "ah_cost")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ message, answer }) => (
                  <tr key={message.id}>
                    <td className="num">{whenText(message.occurred_at)}</td>
                    <td>
                      {ait(language, `k_${message.kind}` as AiTextKey)}
                      {message.chat_role === "MANAGER" && (
                        <span className="ui-small ui-muted">
                          {" · "}
                          {ait(language, "ah_manager_chat")}
                        </span>
                      )}
                    </td>
                    <td className="wrap">{short(message.body)}</td>
                    <td className="wrap">
                      {answer !== null
                        ? short(answer.body)
                        : message.kind === "MORNING_REPORT" ||
                            message.kind === "DAY_REVIEW" ||
                            message.kind === "SUGGESTION" ||
                            message.kind === "TASK_NOTE" ||
                            message.kind === "HANDOVER" ||
                            message.kind === "FAQ_SUGGESTION" ||
                            message.kind === "WARNING" ||
                            message.kind === "HELLO"
                          ? ait(language, "ah_sent_by_app")
                          : "–"}
                    </td>
                    <td className="ui-num num">
                      {answer !== null ? answer.cost : message.cost}
                    </td>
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
          {ait(language, "ah_more")}
        </button>
      )}
    </>
  );
}
