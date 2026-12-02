// U1 (DL-305, WCAG 2.4.2 Page Titled): each page names itself in the browser tab, with the app's
// name, so a person with many tabs, or a screen reader, knows where they are.

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { AppShell } from "./AppShell";
import { APP_TITLE } from "./pageTitle";

afterEach(() => {
  cleanup();
});

function shell(page: "home" | "invoices", language: "en" | "km") {
  return (
    <AppShell
      buildId="test-build"
      capabilities={null}
      displayName="Sokha Chan"
      environment="development"
      language={language}
      notice={null}
      now={() => Date.parse("2026-12-03T03:00:00Z")}
      onLanguageChange={() => undefined}
      onSignOut={() => undefined}
      page={page}
      signOutDisabled={false}
    >
      <p>Page body</p>
    </AppShell>
  );
}

describe("Browser tab titles (U1)", () => {
  it("TEST-FE-2561 the browser tab names the open page, in the app's language, then the app; signed out it names only the app", () => {
    expect(APP_TITLE).toBe("CHETANA Residence Management");
    const { rerender, unmount } = render(shell("invoices", "en"));
    expect(document.title).toBe("Invoices · CHETANA Residence Management");
    rerender(shell("home", "en"));
    expect(document.title).toBe("Home · CHETANA Residence Management");
    rerender(shell("invoices", "km"));
    expect(document.title).toBe("វិក្កយបត្រ · CHETANA Residence Management");
    // Signing out closes the shell: the sign-in screens name only the app.
    unmount();
    expect(document.title).toBe("CHETANA Residence Management");
  });
});
