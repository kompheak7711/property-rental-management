// V1-061 Fix 3 (owner bug list 29/10/2026): "Back or reload must ask before leaving a money
// window." While a money window is open, reload or closing the tab gets the browser's own
// "Leave site?" question, and Back or Forward asks first; if the person stays, the address goes
// back to the money window and the page does not change. "Back to X" at the top of a page asks the
// same question before the address moves (DL-413). Any other page opened from code (a link the
// app follows itself) is not asked about, nor is the address the money window opened at.

import { useLayoutEffect } from "react";

import type { Language } from "../signInText";

const TEXT = {
  leave_money: [
    "Leave this page? A money window is open. Anything not saved yet is lost. If you pressed Save and got no answer, look in Payments before you receive the money again.",
    "ចាកចេញពីទំព័រនេះឬ? ផ្ទាំងប្រាក់កំពុងបើក។ អ្វីដែលមិនទាន់រក្សាទុកនឹងបាត់។ ប្រសិនបើអ្នកបានចុចរក្សាទុក ហើយមិនទទួលបានចម្លើយ សូមមើលក្នុងការបង់ប្រាក់ មុនពេលទទួលប្រាក់ម្តងទៀត។",
  ],
} as const;

const open = new Map<symbol, { message: string; hash: string }>();

/** T30: the sign-out question of each page that holds typed values which are not sent yet, or a
 * payment that may be saved (DL-413). */
const notSent = new Map<symbol, { question: string; onlyHere: boolean }>();

function latest(): { message: string; hash: string } | undefined {
  return [...open.values()].at(-1);
}

// Installed when this module loads, before any page listens to the address, so that staying
// stops the page from following the address.
window.addEventListener("hashchange", (event: HashChangeEvent) => {
  const guard = latest();
  if (
    guard === undefined ||
    event.oldURL === "" ||
    window.location.hash === guard.hash
  )
    return;
  if (window.confirm(guard.message)) return;
  event.stopImmediatePropagation();
  window.history.pushState(null, "", new URL(event.oldURL).hash || "#/");
});
window.addEventListener("beforeunload", (event: BeforeUnloadEvent) => {
  if (latest() === undefined && notSent.size === 0) return;
  event.preventDefault();
});

/** Asks before Back, Forward or reload while `active` (a money window is open). The question goes in
 * the same step as the screen, so a page that says "Payment recorded" no longer asks (T119). */
export function useLeaveGuard(active: boolean, language: Language): void {
  const message = TEXT.leave_money[language === "en" ? 0 : 1];
  useLayoutEffect(() => {
    if (!active) return;
    const id = Symbol("money window");
    open.set(id, { message, hash: window.location.hash });
    return () => {
      open.delete(id);
    };
  }, [active, message]);
}

/** Asks the question of the open money window, if there is one. False: the person stays. */
export function confirmLeave(): boolean {
  const guard = latest();
  return guard === undefined || window.confirm(guard.message);
}

/** While `active` (a page holds typed values that are not sent): reload and closing the tab get the
 * browser's own question, and Sign out asks `question`. Another page of the app does not ask: every
 * page stays mounted, so nothing is lost there. `onlyHere`: the values are gone when another page
 * opens (the open form of Receive payment), so after a no to Sign out no other page may open. The
 * questions change in the same step as the screen, so a page that says "sent" no longer asks
 * (T104). `leaveQuestion`: Back, Forward, a link and "Back to X" ask it too, as for a money window
 * (the Joint Inspection form, DL-424). */
export function useNotSentGuard(
  active: boolean,
  question: string,
  onlyHere = false,
  leaveQuestion?: string,
): void {
  useLayoutEffect(() => {
    if (!active) return;
    const id = Symbol("not sent");
    notSent.set(id, { question, onlyHere });
    if (leaveQuestion !== undefined)
      open.set(id, { message: leaveQuestion, hash: window.location.hash });
    return () => {
      notSent.delete(id);
      open.delete(id);
    };
  }, [active, question, onlyHere, leaveQuestion]);
}

/** Asks before Sign out while typed values are not sent. False: the person stays. */
export function confirmNotSent(): boolean {
  return [...notSent.values()].every(({ question }) =>
    window.confirm(question),
  );
}

/** The open page holds values that are gone when another page opens. */
export function mustStayOnPage(): boolean {
  return [...notSent.values()].some(({ onlyHere }) => onlyHere);
}
