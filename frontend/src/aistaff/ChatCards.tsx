// AI staff design PR 5 (DL-369, mock-up 04/12/2026, boards "Front desk AI: Chats" and
// "Accountant AI: Work log"): the Chats tab of an AI shows its chats like Telegram, not as a
// table. One card for the chat of one person on one day, under a heading for the day: the
// person's messages on the left, the AI's on the right, each with a small line of who, the time
// and the cost. A hand-over is a dashed box, and a long message shows 6 lines and Show all.
// The chats come from the AI's history read as before; who may read them does not change.

import { Fragment, type ReactNode, useState } from "react";

import { dayName } from "../aioffice/text";
import { momentText, todayInPhnomPenh } from "../shell/format";
import { Icon } from "../shell/icons";
import { Chip, type Tone } from "../shell/ui";
import type { Language } from "../signInText";
import { ast } from "./text";

/** A message longer than this, or of more lines than LONG_LINES, shows 6 lines and Show all. */
export const LONG_CHARS = 280;
export const LONG_LINES = 6;

export function isLong(text: string): boolean {
  return text.length > LONG_CHARS || text.split("\n").length > LONG_LINES;
}

/** "07:42" in Phnom Penh. */
export function timeOf(iso: string): string {
  const text = momentText(iso);
  return text.split(" ")[1] ?? text;
}

/** The day in Phnom Penh, "2026-11-29". */
export function dayOf(iso: string): string {
  const moment = new Date(iso);
  return Number.isNaN(moment.getTime()) ? "" : todayInPhnomPenh(moment);
}

/** "Today, Sunday 29/11/2026" for today, otherwise "Saturday 28/11/2026". */
export function dayTitle(
  language: Language,
  day: string,
  today: string = todayInPhnomPenh(),
): string {
  const name = dayName(language, day);
  return day === today ? ast(language, "day_title", name) : name;
}

/** Items with the same key in one group, the groups in the order their first item comes. */
export function groupBy<T>(
  items: readonly T[],
  key: (item: T) => string,
): { key: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const found = key(item);
    const group = groups.get(found);
    if (group === undefined) groups.set(found, [item]);
    else group.push(item);
  }
  return [...groups].map(([found, grouped]) => ({
    key: found,
    items: grouped,
  }));
}

/** The text of a message; past 6 lines it folds, with Show all and Show less. */
export function LongText({
  language,
  text,
}: {
  language: Language;
  text: string;
}) {
  const [open, setOpen] = useState(false);
  if (!isLong(text)) return <span className="ais-text">{text}</span>;
  return (
    <>
      <span className={open ? "ais-text" : "ais-text ais-clamp"}>{text}</span>
      <button
        aria-expanded={open}
        className="ui-btn link ais-more"
        onClick={() => {
          setOpen((now) => !now);
        }}
        type="button"
      >
        {ast(language, open ? "show_less" : "show_all")}
      </button>
    </>
  );
}

export type Mark = readonly [Tone, string];

/** One message of a chat. */
export interface Bubble {
  id: string;
  /** The person on the left; the AI, or the app, on the right. */
  side: "person" | "ai";
  text: string;
  /** The small line under the text: who ("Tenant", "Sent by the app"), the time, the cost. */
  who: string | null;
  time: string;
  cost: string | null;
  /** The AI mark before the small line. */
  ai: boolean;
  /** What kind of message the app sent ("Morning report"), above the text. */
  label: string | null;
  /** A short muted line under the text ("No answer yet"). */
  note: string | null;
  /** The marks of the message ("Problem report filled"). */
  marks: readonly Mark[];
  /** The hand-over box under the message. */
  hand: string | null;
}

/** One chat: one person, or one Telegram chat, on one day. */
export interface Chat {
  id: string;
  day: string;
  title: string;
  /** The time of the chat's first message. */
  when: string;
  head: Mark | null;
  bubbles: Bubble[];
}

export function bubble(
  fields: Pick<Bubble, "id" | "side" | "text" | "time"> & Partial<Bubble>,
): Bubble {
  return {
    who: null,
    cost: null,
    ai: fields.side === "ai",
    label: null,
    note: null,
    marks: [],
    hand: null,
    ...fields,
  };
}

/** A message of the Tenant helper's or the Front desk AI's history. */
export interface ChatMessage {
  id: string;
  kind: string;
  occurred_at: string;
  body: string;
  cost: string;
}

/** A question with its reply, when the reply is on the page. */
export interface ChatRow<M> {
  message: M;
  reply: M | null;
}

/** The card of one chat of questions and replies (Tenant helper, Front desk AI). The rows come
 *  newest first, as the history sends them; the card shows them in the order they were sent.
 *  The chip at the top says how the chat ended: passed to staff, limit reached, or answered by
 *  the AI when every question has its reply. */
export function questionChat<M extends ChatMessage>(
  language: Language,
  id: string,
  newestFirst: readonly ChatRow<M>[],
  parts: {
    title: (first: M) => string;
    /** The person's word on the small line: "Tenant", "Customer". */
    who: string;
    passed: string;
    limit: string;
    marks: (row: ChatRow<M>) => Mark[];
    aiBubble: (item: M, marks: readonly Mark[]) => Bubble;
  },
): Chat {
  const rows = [...newestFirst].reverse();
  const bubbles: Bubble[] = [];
  for (const row of rows) {
    const marks = parts.marks(row);
    const question = row.message;
    if (question.kind !== "QUESTION") {
      bubbles.push(parts.aiBubble(question, marks));
      continue;
    }
    bubbles.push(
      bubble({
        id: question.id,
        side: "person",
        text: question.body,
        who: parts.who,
        time: timeOf(question.occurred_at),
        note: row.reply === null ? ast(language, "chat_no_answer") : null,
        marks: row.reply === null ? marks : [],
      }),
    );
    if (row.reply !== null) bubbles.push(parts.aiBubble(row.reply, marks));
  }
  const all = rows.flatMap((row) =>
    row.reply === null ? [row.message] : [row.message, row.reply],
  );
  const questions = rows.filter((row) => row.message.kind === "QUESTION");
  const head: Mark | null = all.some((item) => item.kind === "HANDOFF")
    ? ["info", parts.passed]
    : all.some((item) => item.kind === "LIMIT")
      ? ["warn", parts.limit]
      : questions.length > 0 && questions.every((row) => row.reply !== null)
        ? ["ok", ast(language, "chat_answered")]
        : null;
  const first = rows[0]?.message;
  return {
    id,
    day: first === undefined ? "" : dayOf(first.occurred_at),
    title: first === undefined ? "" : parts.title(first),
    when: first === undefined ? "" : timeOf(first.occurred_at),
    head,
    bubbles,
  };
}

/** "Tenant · 14:39" or "AI 14:40 · $0.01": each part its own word, a dot between them. */
function Meta({ item }: { item: Bubble }) {
  const parts = [item.who, item.time, item.cost].filter(
    (part): part is string => part !== null && part !== "",
  );
  return (
    <span className="ais-meta">
      {item.ai && <span className="ais-mark">AI</span>}
      {parts.map((part, index) => (
        <Fragment key={`${String(index)}-${part}`}>
          {index > 0 && <span aria-hidden="true">·</span>}
          <span
            className={index === 0 && item.who !== null ? undefined : "ui-num"}
          >
            {part}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

function Marks({ marks }: { marks: readonly Mark[] }) {
  if (marks.length === 0) return null;
  return (
    <span className="ais-marks">
      {marks.map(([tone, words]) => (
        <Chip key={words} tone={tone}>
          {words}
        </Chip>
      ))}
    </span>
  );
}

export function ChatCard({
  language,
  chat,
}: {
  language: Language;
  chat: Chat;
}) {
  return (
    <article aria-label={chat.title} className="ui-card ais-chat">
      <div className="ais-chat-top">
        <h3>{chat.title}</h3>
        <span className="ui-num ui-small ui-muted">{chat.when}</span>
        {chat.head !== null && <Chip tone={chat.head[0]}>{chat.head[1]}</Chip>}
      </div>
      {chat.bubbles.map((item) => (
        <div className="ais-turn" data-side={item.side} key={item.id}>
          <div className={`ais-bubble ais-${item.side}`}>
            {item.label !== null && (
              <span className="ais-label">{item.label}</span>
            )}
            <LongText language={language} text={item.text} />
            {item.note !== null && (
              <span className="ais-note">{item.note}</span>
            )}
            <Marks marks={item.marks} />
            <Meta item={item} />
          </div>
          {item.hand !== null && (
            <div className="ais-hand">
              <Icon name="forward" small />
              <span>{item.hand}</span>
            </div>
          )}
        </div>
      ))}
    </article>
  );
}

/** Items under a heading for each day, newest day first as the items come. */
export function DayGroups<T>({
  language,
  id,
  items,
  dayOfItem,
  keyOf,
  render,
}: {
  language: Language;
  id: string;
  items: readonly T[];
  dayOfItem: (item: T) => string;
  keyOf: (item: T) => string;
  render: (item: T) => ReactNode;
}) {
  const today = todayInPhnomPenh();
  return (
    <div className="ais-days">
      {groupBy(items, dayOfItem).map((group) => (
        <section aria-labelledby={`${id}-${group.key}`} key={group.key}>
          <h2 className="ais-day-head" id={`${id}-${group.key}`}>
            {group.key === "" ? "–" : dayTitle(language, group.key, today)}
          </h2>
          <div className="ais-stack">
            {group.items.map((item) => (
              <Fragment key={keyOf(item)}>{render(item)}</Fragment>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** The chats of an AI under their days. */
export function ChatList({
  language,
  id,
  chats,
}: {
  language: Language;
  id: string;
  chats: readonly Chat[];
}) {
  return (
    <DayGroups
      dayOfItem={(chat) => chat.day}
      id={id}
      items={chats}
      keyOf={(chat) => chat.id}
      language={language}
      render={(chat) => <ChatCard chat={chat} language={language} />}
    />
  );
}
