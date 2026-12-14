// UI standard UX-01 (DL-388), proposed test P1, the page-header part. A screen's head is
// drawn by PageHeader (shell/layouts.tsx) and by nothing else: a screen file outside shell/
// uses no PageHead and no TabHead, writes no <h1> of its own and no head class. The files that
// did on 08/12/2026 have all moved (PageHead and TabHead are gone; DL-389). Three Ledger
// files stay on the list for one `ui-head` row each, which is a card's title row and moves in
// the number-card pull request. The list may only get shorter.
// TEST-FE-2780, P1 the card-grid part (UX-20): a row of number cards is drawn by CardGrid
// (shell/layouts.tsx) and by nothing else, so no screen file outside shell/ writes ui-kpis or
// hr-ov-tiles. The HR tiles stay on its list until they move (T04).
// TEST-FE-2784, P1 the sub-tab part (UX-16): an in-page tab row is SubTabs (shell/ui.tsx) with
// the one underline look, so no screen file outside shell/ writes ui-subtabs and no stylesheet
// outside shell/ styles the sub-tab row.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

type Rule = readonly [string, RegExp];

const HEAD_RULES: readonly Rule[] = [
  ["uses PageHead", /<PageHead\b/],
  ["uses TabHead", /<TabHead\b/],
  ["writes its own <h1>", /<h1\b/],
  [
    "writes a head class (ui-head, shell-head)",
    /["'`][^"'`\n]*(?<![\w-])(?:ui-head|shell-head[\w-]*)(?![\w-])/,
  ],
];

/** The card-grid classes. `ui-kpis-row`, `ui-kpis-pay` and `ui-kpi` are a page's own card look
 *  that CardGrid carries in its `className`, not a grid, so they do not count. */
const GRID_RULES: readonly Rule[] = [
  [
    "writes a card-grid class (ui-kpis, hr-ov-tiles)",
    /["'`][^"'`\n]*(?<![\w-])(?:ui-kpis|hr-ov-tiles)(?![\w-])/,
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

/** The files that still write their own card grid. Only ever remove a line. */
const GRID_NOT_MOVED_YET: ReadonlySet<string> = new Set([
  // The HR "Today" tiles (`hr-ov-tiles`): they move with the card look (T04).
  "hr/AttendancePage.tsx",
  // The HR "Today" tiles (`hr-ov-tiles`): they move with the card look (T04).
  "hr/EmployeeView.tsx",
  // The HR "Today" tiles (`hr-ov-tiles`): they move with the card look (T04).
  "hr/HrOverviewPage.tsx",
]);

/** Every screen file that breaks one of the rules, with what it does. */
function offenders(rules: readonly Rule[]): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const entry of readdirSync("src", { recursive: true })) {
    const file = String(entry).replaceAll("\\", "/");
    if (!file.endsWith(".tsx") || file.includes(".test.")) continue;
    if (SKIPPED.some((folder) => file.startsWith(folder))) continue;
    const source = readFileSync(join("src", file), "utf8");
    const why = rules
      .filter(([, pattern]) => pattern.test(source))
      .map(([name]) => name);
    if (why.length > 0) found.set(file, why);
  }
  return found;
}

describe("One page header (UI standard UX-01, DL-388)", () => {
  it("TEST-FE-2770 (P1) no screen file outside shell/ builds its own page head: no PageHead, no TabHead, no <h1> and no head class, but for the listed files not moved yet; a moved file leaves the list", () => {
    const found = offenders(HEAD_RULES);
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

describe("One card grid (UI standard UX-20, DL-388)", () => {
  it("TEST-FE-2780 (P1, card-grid part, UX-20) no screen file outside shell/ writes its own card grid (ui-kpis, hr-ov-tiles), but for the listed files not moved yet; a moved file leaves the list", () => {
    const found = offenders(GRID_RULES);
    const fresh = [...found]
      .filter(([file]) => !GRID_NOT_MOVED_YET.has(file))
      .map(([file, why]) => `${file}: ${why.join(", ")}`);
    expect(
      fresh,
      "Draw number cards with CardGrid (docs/UI_STANDARD.md, UX-20). Never add a file to the list.",
    ).toEqual([]);
    const moved = [...GRID_NOT_MOVED_YET].filter((file) => !found.has(file));
    expect(
      moved,
      "These files no longer write their own card grid: remove them from the list.",
    ).toEqual([]);
  });
});

/** The sub-tab classes, written in a screen file. */
const SUBTAB_RULES: readonly Rule[] = [
  [
    "writes a sub-tab class (ui-subtabs, ui-subtab-count, ui-subtab-note)",
    /["'`][^"'`\n]*(?<![\w-])ui-subtab(?:s|-count|-note)(?![\w-])/,
  ],
];

describe("One tab look (UI standard UX-16, DL-388)", () => {
  it("TEST-FE-2784 (P1, sub-tab part, UX-16) one tab look: no screen file outside shell/ writes ui-subtabs, and no stylesheet outside shell/ has a rule on ui-subtabs, ui-subtab-count or ui-subtab-note", () => {
    const screens = [...offenders(SUBTAB_RULES)].map(
      ([file, why]) => `${file}: ${why.join(", ")}`,
    );
    expect
      .soft(
        screens,
        `Draw in-page tabs with SubTabs (docs/UI_STANDARD.md, UX-16). Remove these: ${screens.join(" | ")}`,
      )
      .toEqual([]);
    const sheets = readdirSync("src", { recursive: true })
      .map((entry) => String(entry).replaceAll("\\", "/"))
      .filter((file) => file.endsWith(".css") && !file.startsWith("shell/"))
      .filter((file) =>
        /\.ui-subtab(?:s|-count|-note)(?![\w-])/.test(
          // A comment is not a rule.
          readFileSync(join("src", file), "utf8").replace(
            /\/\*[\s\S]*?\*\//g,
            "",
          ),
        ),
      );
    expect
      .soft(
        sheets,
        `Only shell/ styles the sub-tab row (docs/UI_STANDARD.md, UX-16). Remove these rules: ${sheets.join(", ")}`,
      )
      .toEqual([]);
  });
});
