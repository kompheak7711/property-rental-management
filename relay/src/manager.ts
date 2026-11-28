// The AI Manager bot (DL-264, AI Manager step 4): the Owner's private, read-only bot. The relay
// answers every message at once (DL-219) but never answers a question itself: only the office
// app can, with the AI and the app's own figures. So the relay says only:
//   - "/start": the person's own Telegram account number (the Owner types it on the settings
//     card to turn the bot on);
//   - the Owner and the Manager (the accounts on the access list the office sends, DL-288):
//     "Checking the app...";
//   - anyone else: "This bot is private."
// Every message is still kept sealed for the office, which saves the Owner's and the Manager's
// questions and the tries from other accounts in the AI Manager history. A tap on the Manager's
// language buttons ("am:...") is kept for the office too, and its "loading" sign stops at once.

import { readUpdate } from "./telegram.ts";
import type { Outgoing } from "./offline.ts";
import type { Env } from "./types.ts";

// DL-288: the access list holds the Owner and, when set, the Manager: each at most once.
export const MANAGER_ROLES: readonly string[] = ["OWNER", "MANAGER"];
export const MANAGER_TAP = "am:";

const TEXTS = {
  account: [
    "Your Telegram account number is {0}. The Owner types it in the app: Settings, AI Manager.",
    "លេខគណនី Telegram របស់អ្នកគឺ {0}។ ម្ចាស់វាយលេខនេះក្នុងកម្មវិធី៖ ការកំណត់ អ្នកគ្រប់គ្រង AI។",
  ],
  checking: ["Checking the app...", "កំពុងពិនិត្យកម្មវិធី..."],
  private: ["This bot is private.", "បូតនេះជាបូតឯកជន។"],
} as const;

export interface ManagerFacts {
  answered: boolean;
  said: "account" | "checking" | "private" | null;
  owner: boolean;
  manager: boolean;
}

function words(
  key: keyof typeof TEXTS,
  language: string | undefined,
  value = "",
): string {
  return TEXTS[key][language === "km" ? 1 : 0].replace("{0}", value);
}

function messageText(update: Record<string, unknown>): string | undefined {
  const message = update.message;
  if (typeof message !== "object" || message === null) return undefined;
  const text = (message as Record<string, unknown>).text;
  return typeof text === "string" ? text : undefined;
}

export async function managerAnswer(
  env: Env,
  update: Record<string, unknown>,
): Promise<{ facts: ManagerFacts; out: Outgoing[] }> {
  const facts = readUpdate(update);
  const none = {
    facts: { answered: false, said: null, owner: false, manager: false },
    out: [],
  };
  // Only a private chat's message gets an answer (not a button press, not a group).
  if (
    facts.userId === undefined ||
    facts.chatId === undefined ||
    facts.chatId !== facts.userId ||
    typeof update.message !== "object" ||
    update.message === null
  ) {
    return none;
  }
  const access = await env.DB.prepare(
    "SELECT role FROM access WHERE bot = 'MANAGER' AND user_id = ?",
  )
    .bind(facts.userId)
    .first<{ role: string }>();
  const owner = access?.role === "OWNER";
  const manager = access?.role === "MANAGER";
  const text = (messageText(update) ?? "").trim();
  const said: ManagerFacts["said"] = /^\/start(\s|@|$)/.test(text)
    ? "account"
    : owner || manager
      ? "checking"
      : "private";
  return {
    facts: { answered: true, said, owner, manager },
    out: [
      {
        bot: "MANAGER",
        chatId: facts.chatId,
        said: {
          text: words(said, facts.languageCode, String(facts.userId)),
        },
      },
    ],
  };
}
