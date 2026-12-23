import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { LANGUAGE_STORAGE_KEY } from "./signInText";

// Task T64 (UX-57, DL-406): the screens are in English only while the language switch is off.
// Synthetic data only.

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    clear: () => {
      values.clear();
    },
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    },
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

const session = {
  actor_id: "actor-1",
  authenticated_at: "2026-08-22T10:00:00Z",
  last_activity_at: "2026-08-22T10:00:00Z",
  idle_expires_at: "2099-08-22T10:30:00Z",
  absolute_expires_at: "2099-08-23T10:00:00Z",
  mfa_assurance: "totp",
  reauthenticated_at: null,
};

beforeEach(() => {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: memoryStorage(),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            data: session,
            meta: { request_id: "restore-session" },
          }),
        ),
      ),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.documentElement.lang = "en";
});

interface Look {
  heading: string;
  buttons: number;
  page: string;
}

/** The title, the number of language buttons and the language of the page, as the person gets them. */
function look(headingId: string): Look {
  return {
    heading: document.getElementById(headingId)?.textContent ?? "(none)",
    buttons: ["ខ្មែរ", "EN"].flatMap((name) =>
      screen.queryAllByRole("button", { name }),
    ).length,
    page: document.documentElement.lang,
  };
}

function check(where: string, found: Look, want: Look) {
  expect
    .soft(
      found.heading === want.heading &&
        found.buttons === want.buttons &&
        found.page === want.page,
      `${where}: heading "${found.heading}", want "${want.heading}"; language buttons ${String(found.buttons)}, want ${String(want.buttons)}; page language ${found.page}, want ${want.page}`,
    )
    .toBe(true);
}

describe("the language switch", () => {
  it("TEST-FE-2894 (UX-57) with Khmer saved in the browser, the sign-in page and the signed-in app are in English with no language buttons while the switch is off, and the saved choice stays; with the switch on both are in Khmer with the buttons", async () => {
    const states = [
      { name: "Switch off", on: false, buttons: 0, page: "en" },
      { name: "Switch on", on: true, buttons: 2, page: "km" },
    ];
    for (const { name, on, buttons, page } of states) {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, "km");
      if (on) vi.stubGlobal("chetanaLanguageSwitch", true);

      // A sign-in of its own, so the app does not look for a session and stays on the sign-in page.
      render(
        <App
          authenticate={() => Promise.reject(new Error("not used"))}
          buildId="test-build"
          environment="development"
        />,
      );
      check(`${name}, km saved, sign-in page`, look("sign-in-heading"), {
        heading: on ? "ចូលប្រព័ន្ធ" : "Sign in",
        buttons,
        page,
      });
      cleanup();

      // The session is still open, so the app goes straight to the page of the address.
      window.history.replaceState(null, "", "#/account");
      render(<App buildId="test-build" environment="development" />);
      await waitFor(() => {
        expect(document.getElementById("page-title")).not.toBeNull();
      });
      check(`${name}, km saved, signed-in app`, look("page-title"), {
        heading: on ? "គណនីរបស់ខ្ញុំ" : "My account",
        buttons,
        page,
      });
      cleanup();

      expect
        .soft(
          window.localStorage.getItem(LANGUAGE_STORAGE_KEY),
          `${name}: the language saved in the browser`,
        )
        .toBe("km");
    }
  });
});
