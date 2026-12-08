// UI standard UX-01 (DL-388), proposed test P1, the page-header part. A screen's head is
// drawn by PageHeader (shell/layouts.tsx) and by nothing else: a screen file outside shell/
// uses no PageHead and no TabHead, writes no <h1> of its own and no head class. The files that
// did on 08/12/2026 have all moved (PageHead and TabHead are gone; DL-389). Three Ledger
// files stay on the list for one `ui-head` row each, which is a card's title row and moves in
// the number-card pull request. The list may only get shorter. The card-grid classes of P1 (ui-kpis, ui-subtabs,
// hr-ov-tiles) join in the pull request that builds CardGrid on every page.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RULES: readonly (readonly [string, RegExp])[] = [
  ["uses PageHead", /<PageHead\b/],
  ["uses TabHead", /<TabHead\b/],
  ["writes its own <h1>", /<h1\b/],
  [
    "writes a head class (ui-head, shell-head)",
    /["'`][^"'`\n]*(?<![\w-])(?:ui-head|shell-head[\w-]*)(?![\w-])/,
  ],
];

/** Not screens of the signed-in app. shell/ holds the shared parts themselves. signin/ is the
 *  sign-in screen: it is shown before the app's frame, has no page header and keeps its own
 *  <h1> (the standard covers the signed-in app only). test/ holds test tools. */
const SKIPPED = ["shell/", "signin/", "test/"];

/** The files that still build their own head. Only ever remove a line. */
const NOT_MOVED_YET: ReadonlySet<string> = new Set([
  // A card's title row (`ui-head`), not a page head: it moves in the number-card pull request.
  "ledger/BooksCheckPage.tsx",
  // A card's title row (`ui-head`), not a page head: it moves in the number-card pull request.
  "ledger/BudgetPage.tsx",
  // A card's title row (`ui-head`), not a page head: it moves in the number-card pull request.
  "ledger/MonthEndPage.tsx",
]);

/** Every screen file that breaks the rule, with what it does. */
function offenders(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const entry of readdirSync("src", { recursive: true })) {
    const file = String(entry).replaceAll("\\", "/");
    if (!file.endsWith(".tsx") || file.includes(".test.")) continue;
    if (SKIPPED.some((folder) => file.startsWith(folder))) continue;
    const source = readFileSync(join("src", file), "utf8");
    const why = RULES.filter(([, pattern]) => pattern.test(source)).map(
      ([name]) => name,
    );
    if (why.length > 0) found.set(file, why);
  }
  return found;
}

describe("One page header (UI standard UX-01, DL-388)", () => {
  it("TEST-FE-2770 (P1) no screen file outside shell/ builds its own page head: no PageHead, no TabHead, no <h1> and no head class, but for the listed files not moved yet; a moved file leaves the list", () => {
    const found = offenders();
    const fresh = [...found]
      .filter(([file]) => !NOT_MOVED_YET.has(file))
      .map(([file, why]) => `${file}: ${why.join(", ")}`);
    expect(
      fresh,
      "Draw the page head with PageHeader (docs/UI_STANDARD.md, UX-01). Never add a file to the list.",
    ).toEqual([]);
    const moved = [...NOT_MOVED_YET].filter((file) => !found.has(file));
    expect(
      moved,
      "These files no longer build their own head: remove them from the list.",
    ).toEqual([]);
  });

  it("TEST-FE-2776 (UX-19, DL-389) the header's tab row has one look: no stylesheet outside shell/ has a rule on shell-tabs or shell-tab, so no page turns its tabs into a grid of boxes", () => {
    const found = readdirSync("src", { recursive: true })
      .map((entry) => String(entry).replaceAll("\\", "/"))
      .filter((file) => file.endsWith(".css") && !file.startsWith("shell/"))
      .filter((file) =>
        /\.shell-tabs?(?![\w-])/.test(readFileSync(join("src", file), "utf8")),
      );
    expect(found).toEqual([]);
  });
});
