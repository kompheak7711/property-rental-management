// When the office stops collecting (DL-294, owner 30 Nov 2026: "If there is a gap, you can add a
// fix and a short "we are back" message to the plan"). The relay is always on, so it is the one
// that knows when the server stops:
//   - the Owner's alert: the office (the cloud server) has collected nothing for 10 minutes, a
//     message from the alert bot, again every 12 hours while it lasts, and one message when the
//     server collects again, with how long it was away and how many messages wait;
//   - "We are back": each person who heard the "system down" words gets one short message, in
//     their language, at the office's first collection after the stop. Their answer follows.
// The alert bot is given only by the cloud server's telegram-setup.sh, for that server's office
// key: after a move back to the Mac test app (another office key) the relay sends no alert.

import { sha256Hex } from "./seal.ts";
import { message, offlineTexts, send } from "./offline.ts";
import {
  offlineBody,
  type CustomerTexts,
  type StaffTexts,
} from "./offline_bots.ts";
import { words } from "./manager.ts";
import type { BotCode, Env } from "./types.ts";

export const ALERT_AFTER_SECONDS = 10 * 60;
export const ALERT_AGAIN_SECONDS = 12 * 60 * 60;
// Cloudflare's free plan allows 50 outside calls in one request: the rest go at the next
// collection (10 seconds later).
export const BACK_PER_CALL = 20;
const TITLE = "CHETANA Residence Management: health alert";
const TOKEN = /^[0-9]{5,16}:[A-Za-z0-9_-]{30,64}$/;
const CHAT = /^-?[0-9]{1,20}$/;
const FINGERPRINT = /^[0-9a-f]{64}$/;

interface AlertBot {
  token: string;
  chat_id: string;
  // When the server gave it (seconds): no alert until the server has collected since then, so a
  // stop of the Mac test app before the move is not reported.
  since: number;
}

// The alert bot, only when it was given for the office key the relay seals for now.
export async function alertBot(env: Env): Promise<AlertBot | null> {
  if (!env.ALERT_BOT) {
    return null;
  }
  let given: Record<string, unknown>;
  try {
    given = JSON.parse(env.ALERT_BOT) as Record<string, unknown>;
  } catch {
    return null;
  }
  const { token, chat_id: chat, office, since } = given;
  if (
    typeof token !== "string" ||
    !TOKEN.test(token) ||
    typeof chat !== "string" ||
    !CHAT.test(chat) ||
    typeof office !== "string" ||
    !FINGERPRINT.test(office) ||
    (since !== undefined && !Number.isSafeInteger(since))
  ) {
    return null;
  }
  const mine = await officeFingerprint(env.OFFICE_PUBLIC_KEY);
  return mine === office
    ? { token, chat_id: chat, since: (since as number | undefined) ?? 0 }
    : null;
}

// The SHA-256 of the office's public key as Cloudflare keeps it (the line ends at the close
// left out), the same as deploy/cloud/container/relay-keys.py works out.
export async function officeFingerprint(pem: string): Promise<string> {
  const bytes = new TextEncoder().encode(pem.trim());
  return sha256Hex(bytes);
}

async function sendAlert(
  env: Env,
  bot: AlertBot,
  text: string,
  fetcher: typeof fetch,
): Promise<boolean> {
  const api = env.TELEGRAM_API ?? "https://api.telegram.org";
  try {
    const answer = await fetcher(`${api}/bot${bot.token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: bot.chat_id, text }),
    });
    return answer.ok;
  } catch {
    return false;
  }
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

// "35 minutes", "1 hour 20 minutes", "2 days 3 hours".
export function howLong(seconds: number): string {
  const minutes = Math.max(1, Math.floor(seconds / 60));
  if (minutes < 60) {
    return plural(minutes, "minute");
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    const rest = minutes % 60;
    return rest === 0
      ? plural(hours, "hour")
      : `${plural(hours, "hour")} ${plural(rest, "minute")}`;
  }
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest === 0
    ? plural(days, "day")
    : `${plural(days, "day")} ${plural(rest, "hour")}`;
}

async function lastSeen(env: Env): Promise<number | null> {
  const seen = await env.DB.prepare(
    "SELECT max(at) AS at FROM office_seen",
  ).first<{ at: number | null }>();
  return seen?.at ?? null;
}

async function waitingItems(env: Env): Promise<number> {
  const row = await env.DB.prepare("SELECT count(*) AS n FROM items").first<{
    n: number;
  }>();
  return row?.n ?? 0;
}

// Every 5 minutes (the relay's timer): the Owner's alert while the office collects nothing.
export async function watchOffice(
  env: Env,
  now: number,
  fetcher: typeof fetch,
): Promise<void> {
  const bot = await alertBot(env);
  const seen = await lastSeen(env);
  if (
    !bot ||
    seen === null ||
    seen < bot.since ||
    now - seen < ALERT_AFTER_SECONDS
  ) {
    return; // the "back" message goes at the office's next collection (officeBack)
  }
  const state = await env.DB.prepare(
    "SELECT away_since, alerted_at FROM office_alert WHERE id = 1",
  ).first<{ away_since: number; alerted_at: number }>();
  if (state && now - state.alerted_at < ALERT_AGAIN_SECONDS) {
    return;
  }
  const waiting = await waitingItems(env);
  const text = state
    ? `${TITLE}\nSTILL: The cloud server has not collected Telegram messages for ` +
      `${howLong(now - seen)}. Waiting now: ${waiting}.`
    : `${TITLE}\nNEW: The cloud server has not collected Telegram messages for ` +
      `${howLong(now - seen)}. The relay keeps them safe for 7 days. Waiting now: ${waiting}.`;
  if (!(await sendAlert(env, bot, text, fetcher))) {
    return; // tried again in 5 minutes
  }
  await env.DB.prepare(
    "INSERT INTO office_alert (id, away_since, alerted_at) VALUES (1, ?, ?) " +
      "ON CONFLICT (id) DO UPDATE SET alerted_at = excluded.alerted_at",
  )
    .bind(seen, now)
    .run();
}

// At each collection by the office: the Owner's "back" alert after an alert, then "We are back"
// to the people who heard the "system down" words.
export async function officeBack(
  env: Env,
  now: number,
  fetcher: typeof fetch,
): Promise<void> {
  const state = await env.DB.prepare(
    "SELECT away_since FROM office_alert WHERE id = 1",
  ).first<{ away_since: number }>();
  if (state) {
    const bot = await alertBot(env);
    if (bot) {
      const waiting = await waitingItems(env);
      await sendAlert(
        env,
        bot,
        `${TITLE}\nFIXED: The cloud server is back after ${howLong(now - state.away_since)}. ` +
          `It is collecting ${waiting} waiting messages now.`,
        fetcher,
      );
    }
    await env.DB.prepare("DELETE FROM office_alert WHERE id = 1").run();
  }
  const rows = await env.DB.prepare(
    "SELECT bot, chat_id, language FROM waiting ORDER BY at, bot, chat_id LIMIT ?",
  )
    .bind(BACK_PER_CALL)
    .all<{ bot: BotCode; chat_id: number; language: string }>();
  if (rows.results.length === 0) {
    return;
  }
  const texts = new Map<BotCode, Parameters<typeof message>[0] | null>();
  const textsOf = async (bot: BotCode) => {
    if (!texts.has(bot)) {
      texts.set(
        bot,
        bot === "TENANT"
          ? await offlineTexts(env, "TENANT")
          : bot === "CUSTOMER"
            ? await offlineBody<CustomerTexts>(env, "CUSTOMER")
            : bot === "STAFF"
              ? await offlineBody<StaffTexts>(env, "STAFF")
              : null,
      );
    }
    return texts.get(bot) ?? null;
  };
  for (const row of rows.results) {
    const found = row.bot === "MANAGER" ? null : await textsOf(row.bot);
    const said =
      row.bot === "MANAGER"
        ? { text: words("back", row.language) }
        : found
          ? message(found, "back", row.language)
          : null;
    if (said) {
      await send(env, { bot: row.bot, chatId: row.chat_id, said }, fetcher);
    }
  }
  await env.DB.prepare(
    "DELETE FROM waiting WHERE bot || ':' || chat_id IN (SELECT value FROM json_each(?))",
  )
    .bind(
      JSON.stringify(rows.results.map((row) => `${row.bot}:${row.chat_id}`)),
    )
    .run();
}
