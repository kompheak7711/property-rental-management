// DL-397: a made-up network for the tests of a Ledger save that sends a key. It answers each call of
// the real client, and keeps the key and the input of each save. It also holds the sentences a
// dialog shows after a try that failed, and one list of what is wrong for each part of a test.

import { expect, vi } from "vitest";

export const NOT_SAVED = "This was not saved. Try again.";
export const NOT_KNOWN =
  "The app did not get a clear answer, so it is not known if this was saved. Reload the page and check before you try again.";
/** No clear answer: the same button sends the same key again. */
export const SAME_BUTTON =
  "The app did not get a clear answer, so it is not known if this was saved. Press the same button again: it is saved only once. Or press Cancel and check the page.";
/** An earlier try was saved, and the last press sent something else with its key. */
export const EARLIER_SAVED =
  "An earlier try was saved. This last try did not change it. Press Cancel and check the page.";
/** Added to the saved message when the read after the save failed. */
export const UNREAD =
  "This was saved, but its number could not be loaded. Do not send it again.";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The last value of each save: its key, a text in the form of a UUID. */
export const A_KEY: unknown = expect.stringMatching(UUID);

/** What the made-up network does with one call. */
export type Answer = () => Promise<Response>;

export const lost: Answer = () =>
  Promise.reject(new TypeError("Failed to fetch"));

export function answers(status: number, body: object | string): Answer {
  return () =>
    Promise.resolve(
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
      }),
    );
}

export function refuses(status: number, message: string, code: string): Answer {
  return answers(status, { error: { code, message } });
}

export interface SentSave {
  path: string;
  key: string | null;
  body: string;
}

/** Answers each save and each read by its path, and keeps the saves that were sent. */
export function keptSaves(
  answerSave: (path: string) => Answer,
  answerRead: (path: string) => Answer,
): SentSave[] {
  const sent: SentSave[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET") return answerRead(path)();
      sent.push({
        path,
        key: new Headers(init?.headers).get("Idempotency-Key"),
        body: typeof init?.body === "string" ? init.body : "",
      });
      return answerSave(path)();
    }),
  );
  return sent;
}

/** The app sends a save only with this cookie. */
export function signIn(): void {
  vi.spyOn(document, "cookie", "get").mockReturnValue(
    "__Host-prm_csrf=token-1",
  );
}

export function keyForm(save: SentSave | undefined): string {
  if (save === undefined) return "nothing was sent";
  if (save.key === null) return "none";
  return UUID.test(save.key) ? "a UUID" : `not a UUID: ${save.key}`;
}

/** The key of a save beside the key of an earlier one: "the same key" or "another key". */
export function keyBeside(
  save: SentSave | undefined,
  earlier: SentSave | undefined,
): string {
  const form = keyForm(save);
  if (form !== "a UUID") return form;
  return save?.key === earlier?.key ? "the same key" : "another key";
}

/** The input of a save beside the input of an earlier one. */
export function inputBeside(
  save: SentSave | undefined,
  earlier: SentSave | undefined,
): string {
  if (save === undefined) return "nothing was sent";
  return save.path === earlier?.path && save.body === earlier.body
    ? "the same input"
    : "another input";
}

/**
 * What is wrong in each state of the page, and one failure for each part of a test. Each fault has
 * one line, with every state that has it.
 */
export function faultList() {
  const faults = new Map<string, string[]>();
  return {
    /** Starts a state of the page. The function it returns compares one part of it. */
    state: (where: string) => (part: string, found: string, right: string) => {
      if (found === right) return;
      const fault = `${part}: expected "${right}", found "${found}"`;
      faults.set(fault, [...(faults.get(fault) ?? []), where]);
    },
    report: (part: string) => {
      const lines = [...faults].map(
        ([fault, places]) => `${places.join("; ")}, ${fault}`,
      );
      expect.soft(lines.length, `${part}:\n${lines.join("\n")}\n`).toBe(0);
      faults.clear();
    },
  };
}
