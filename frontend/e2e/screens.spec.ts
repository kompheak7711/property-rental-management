// UI v81 (owner 08/11/2026 06:55, point 4): every screen in e2e/screens.ts at the five sizes.
// The check FAILS on: horizontal page overflow; a button, link or tab under 44 × 44 px; colour
// contrast under 4.5:1 (axe-core); cut-off text or numbers; a role badge inside a button; a
// card alone in a grid row on a desktop (not in a card grid, see 5b); two stacked tables; and
// (owner 08/11/2026 09:57) any visible text that is an internal ID or placeholder ("LEASE-" +
// hex, a UUID, "Primary Lease Customer"...). Card grids (UX-21 to UX-23, DL-388): a grid of
// number cards holds 4 cards a row when the grid is 920 px wide or more and 2 under it, never 3
// or 5, its last row left-aligned, its cards of one width and one height, each card one
// quarter of the grid from 920 px and one half under it, so no card stretches (R1-01); this
// runs on the head-only screens too. Check 12 measures Home with 16 cards, as the owner saw it
// live; check 12b shows that a stretched card is caught. Check 14 (UX-33, UX-37, DL-388): the
// section cards of the HR overview sit in two equal columns from 1024 px and in one under it,
// the cards of one row have one height, and no card title or label has capitals or letter
// spacing. Owner 12/11/2026 10:47: on a wide
// screen the menu's colour fills its column to the bottom of the page. U3 (DL-313): a text size
// off the scale. The side menu is checked with the page. One page header (UI standard UX-01, DL-389): each screen has one page header with its
// one <h1>, and nothing of the page above it. The problems are listed in the failure message.
// One title line (UX-01, UX-02, DL-389): the title is at one height in its header on every page,
// with or without a line under it and with or without buttons, and a button beside the title
// is centred on the title's line. The header starts at one distance under the top bar on every
// page, with the fitted look or without it (UX-01, UX-32). The fitted look stays (UX-32): at
// 1440×900 Expense requests scrolls its table in its own box and the page does not scroll.
// The Supplier bills table (check 13, UX-47) shows every column uncut on a desktop window.
// A supplier bill that waits for the Owner (check 21, UX-45, UX-47) is the first row, its mark whole.
// The tables of Expenses, Fixed assets and Budget vs actual (check 22, UX-47) fit their box too.
// The top row of each Attendance card (check 15, UX-34) has padding, its controls at the right
// and the shift switch on the next row.
// Back on a phone (check 16, UX-45), also two steps at once, leaves the Pay dialog of Supplier
// bills open while its save is still running, and closes it after the answer.
// A new expense request saved on a phone opens its own page (check 17, UX-45), and one Back does
// not bring the form back; check 17b shows that a lost page is caught.
// A form that opens from another form on a phone stays open (check 23), and one Back closes it.
// When the confirm step of Receive payment closes after no clear answer, the warning on the form is
// in view (check 24, UX-42, UX-45).
// While a press in a window runs, and after its answer, the focus and Tab stay in it (check 30, UX-42).
// When the list of buildings could not be loaded, the open menu says so, and New Unit shows the
// Building box with a notice and Retry (check 25, UX-45).
// When one Unit could not be loaded, its page says so with Retry, not that it was not found (check
// 27, UX-45).
// The tables of Buildings and of Unit features have the new rows, and their steps are signs alone
// (check 28, UX-60, UX-71, UX-73).
// After New Unit got no clear answer, a message over the Units list says so, with Retry and a link to
// the Unit (check 29, UX-45).
// While a table scrolls, its column headings stay in view, nothing covers them and each row name
// stays in its own row; Budget's account names stay at the left too (check 18, UX-47).
// Each amount in the value lists of Bank and cash and Month end is whole, on one line, and ends at
// the right edge of its list; so does each amount of Books check on a phone (check 19, UX-49).
// Budget says that amounts put on the page are not sent yet (check 20, UX-45).
// A screenshot of each screen and size goes to e2e/results/shots.

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

import { loadFixture, replay } from "./replay";
import { SCREENS, SIZES, type Screen } from "./screens";

const SHOTS = join(import.meta.dirname, "results", "shots");

/** Runs in the page: the layout checks that need the drawn boxes. With `headOnly` (a page with
 *  no fixture of its own) only the page-header problems of check 9 come back. */
function audit([width, headOnly]: [number, boolean]): string[] {
  const desktop = width >= 1024;
  const problems: string[] = [];
  const view = document.getElementById("shell-view") ?? document.body;
  const nav = document.getElementById("shell-nav");
  const visible = (el: Element): boolean => {
    if (el.closest("[hidden]") !== null) return false;
    // A folded <details> (the "Earlier forms" under a page) still gives its content boxes in
    // Chromium, but nothing in it is drawn until it is opened; only its <summary> shows.
    const folded = el.closest("details:not([open])");
    if (folded !== null && el.closest("summary")?.parentElement !== folded)
      return false;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const box = el.getBoundingClientRect();
    // A 1 × 1 box is a heading for screen readers only (.ui-sr), not drawn text.
    return box.width > 1 && box.height > 1;
  };
  const describe = (el: Element): string => {
    const text = el.textContent.trim().replace(/\s+/g, " ").slice(0, 40);
    const cls = el.getAttribute("class");
    return `<${el.tagName.toLowerCase()}${cls ? ` class="${cls}"` : ""}> "${text}"`;
  };
  const round = (box: DOMRect) =>
    `${String(Math.round(box.width))}×${String(Math.round(box.height))}`;

  // 1. Horizontal page overflow.
  const pageWidth = Math.max(
    document.documentElement.scrollWidth,
    document.body.scrollWidth,
  );
  if (pageWidth > window.innerWidth + 1)
    problems.push(
      `horizontal overflow: the page is ${String(pageWidth)}px wide in a ${String(window.innerWidth)}px window`,
    );

  // The page and, where it is on screen, the side menu (UI v81 side menu, owner 08/11/2026).
  const roots = nav !== null && visible(nav) ? [view, nav] : [view];
  const all = <T extends Element>(selector: string): T[] =>
    roots.flatMap((root) => [...root.querySelectorAll<T>(selector)]);

  // 2. Buttons, links and tabs under 44 × 44 px (a checkbox or radio counts with its label).
  const targets = all<HTMLElement>(
    'a[href], button, [role="button"], [role="tab"], summary, input[type="checkbox"], input[type="radio"]',
  );
  for (const el of targets) {
    if (!visible(el)) continue;
    const measured =
      el instanceof HTMLInputElement ? (el.closest("label") ?? el) : el;
    const box = measured.getBoundingClientRect();
    if (box.width < 44 - 0.5 || box.height < 44 - 0.5)
      problems.push(`target under 44×44 (${round(box)}): ${describe(el)}`);
  }

  // 3. Cut-off text or numbers: text clipped inside a box that does not scroll, or a number
  //    that runs past its box.
  for (const el of all<HTMLElement>("*")) {
    if (!visible(el)) continue;
    const style = getComputedStyle(el);
    const clips = (value: string) => value === "hidden" || value === "clip";
    // A document sheet (an Invoice, a Receipt) is drawn scaled to its column (SheetFrame), so
    // its frame always holds a box of the paper's own width. It is cut off only when the sheet
    // as drawn runs past its frame.
    if (el.classList.contains("ui-sheetwrap")) {
      const sheet = el.querySelector(".ui-sheet");
      if (sheet !== null) {
        const drawn = sheet.getBoundingClientRect();
        const frame = el.getBoundingClientRect();
        if (drawn.right > frame.right + 1 || drawn.bottom > frame.bottom + 1)
          problems.push(
            `cut-off sheet in ${describe(el)} (drawn ${round(drawn)} in ${round(frame)})`,
          );
      }
      continue;
    }
    // AI staff design PR 5 (DL-369): a long chat message shows 6 lines on purpose while its
    // Show all button, right after it, is there to open the rest.
    const more = el.nextElementSibling;
    const folded =
      el.classList.contains("ais-clamp") &&
      more instanceof HTMLButtonElement &&
      more.getAttribute("aria-expanded") === "false" &&
      visible(more);
    const clipped =
      (clips(style.overflowX) && el.scrollWidth > el.clientWidth + 1) ||
      (clips(style.overflowY) && el.scrollHeight > el.clientHeight + 1);
    if (clipped && !folded && el.textContent.trim() !== "")
      problems.push(
        `cut-off text in ${describe(el)} (${String(el.scrollWidth)}×${String(el.scrollHeight)} in ${String(el.clientWidth)}×${String(el.clientHeight)})`,
      );
    if (
      style.whiteSpace === "nowrap" &&
      el.children.length === 0 &&
      el.textContent.trim() !== ""
    ) {
      const parent = el.parentElement;
      // Administration review fix 2 (owner 13/11/2026): a row of tabs that slides sideways
      // holds tabs past its edge on purpose; they are reached by sliding the row.
      const slides =
        parent !== null &&
        /^(auto|scroll)$/.test(getComputedStyle(parent).overflowX) &&
        parent.scrollWidth > parent.clientWidth + 1;
      if (parent !== null && !slides) {
        const box = el.getBoundingClientRect();
        const outer = parent.getBoundingClientRect();
        if (box.right > outer.right + 1 || box.left < outer.left - 1)
          problems.push(
            `text runs past its box: ${describe(el)} in ${describe(parent)}`,
          );
      }
    }
  }

  // 4. A role badge inside a button.
  for (const el of all<HTMLElement>('button, a.ui-btn, [role="button"]')) {
    if (!visible(el)) continue;
    if (
      el.querySelector(".ui-badge, .ui-chip") !== null ||
      /\b(manager|owner)\b/i.test(el.textContent)
    )
      problems.push(`role badge inside a button: ${describe(el)}`);
  }

  // 5. A card alone in a grid row on a desktop. A card grid (.ui-kpis) is measured by 5b
  //    (cardGrids), where one card may be alone in the last row, at the left (UX-22).
  if (desktop) {
    const grids = new Set<HTMLElement>();
    for (const card of view.querySelectorAll<HTMLElement>(
      ".ui-card, .ui-kpi, .ui-tile, [class*='card']",
    )) {
      const parent = card.parentElement;
      if (
        parent !== null &&
        !parent.classList.contains("ui-kpis") &&
        visible(card)
      )
        grids.add(parent);
    }
    for (const grid of grids) {
      const cards = [...grid.children].filter(
        (child): child is HTMLElement =>
          child instanceof HTMLElement &&
          /\b(ui-card|ui-kpi|ui-tile)\b|card/.test(child.className) &&
          visible(child),
      );
      if (cards.length < 2) continue;
      const rows = new Map<number, number>();
      for (const card of cards) {
        const top = Math.round(card.getBoundingClientRect().top);
        rows.set(top, (rows.get(top) ?? 0) + 1);
      }
      const counts = [...rows.values()];
      if (counts.length > 1 && Math.max(...counts) > 1 && counts.includes(1))
        problems.push(
          `a card alone in a grid row: ${describe(grid)} (rows of ${counts.join(", ")})`,
        );
    }
  }

  // 5b. Card grids: see cardGrids below, run beside this audit.

  // 5c. Owner 12/11/2026 10:47: on a wide screen (the menu beside the page) the menu's colour
  //     fills its column to the bottom of the page, however long the page is.
  if (width > 1080) {
    const shell = document.querySelector<HTMLElement>(".shell");
    const menu = document.querySelector<HTMLElement>(".shell-nav");
    if (shell !== null && menu !== null) {
      const paint = getComputedStyle(shell);
      const colour = getComputedStyle(menu).backgroundColor;
      const column = menu.getBoundingClientRect().width;
      const bottom = shell.getBoundingClientRect().bottom + window.scrollY;
      if (
        !paint.backgroundImage.includes(colour) ||
        paint.backgroundSize !== `${String(column)}px 100%` ||
        bottom < document.documentElement.scrollHeight - 1
      )
        problems.push(
          `the menu's colour does not fill its column to the bottom of the page (${paint.backgroundImage} ${paint.backgroundSize}, column ${String(column)}px, shell ends at ${String(Math.round(bottom))} of ${String(document.documentElement.scrollHeight)})`,
        );
    }
  }

  // 6. Two stacked tables.
  const tables = [...view.querySelectorAll("table")]
    .filter(visible)
    .map((table) => table.getBoundingClientRect());
  for (let i = 0; i < tables.length; i += 1)
    for (let j = i + 1; j < tables.length; j += 1) {
      const a = tables[i];
      const b = tables[j];
      if (a === undefined || b === undefined) continue;
      const sideBySide = a.right <= b.left + 1 || b.right <= a.left + 1;
      if (!sideBySide)
        problems.push(`two stacked tables (${round(a)} and ${round(b)})`);
    }

  // 7. Internal IDs or placeholder text anywhere a person can read (owner 08/11/2026 09:57):
  //    "LEASE-0a96849c55e3", a UUID, a long hex key, "Primary Lease Customer"... The build id at
  //    the foot of the menu is the one hex a person may see.
  const internal = [
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
    /\b[A-Z]{2,8}-[0-9a-f]{6,}\b/,
    /\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{16,}\b/i,
    /\b(?:Primary Lease (?:Customer|Tenant)|Lease Service|Synthetic|Lorem ipsum|TODO|undefined|null|NaN|\[object Object\]|Test (?:Customer|Unit|Lease|Tenant|Property))\b/,
  ];
  const seen = new Set<string>();
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (
      let node = walker.nextNode();
      node !== null;
      node = walker.nextNode()
    ) {
      const parent = node.parentElement;
      if (parent === null || !visible(parent)) continue;
      if (parent.closest(".shell-build, script, style") !== null) continue;
      const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text === "") continue;
      for (const pattern of internal) {
        const match = pattern.exec(text);
        if (match === null) continue;
        const key = `${match[0]}|${describe(parent)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        problems.push(
          `internal ID or placeholder text "${match[0]}" in ${describe(parent)}`,
        );
      }
    }
  }

  // 8. Text sizes (U3, DL-313; the owner's answer Q2 in DL-304): all drawn text is one of the
  //    seven sizes, 12, 14, 15, 16, 18, 22 and 28 px, with 13 px in place of 12 in Khmer. This
  //    also catches text the browser sizes by itself. The printed sheets keep their pt sizes,
  //    and a KPI number grows and shrinks between two of the sizes to fit its card.
  const scale = new Set(
    document.documentElement.lang === "km"
      ? [13, 14, 15, 16, 18, 22, 28]
      : [12, 14, 15, 16, 18, 22, 28],
  );
  const sized = new Set<string>();
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (
      let node = walker.nextNode();
      node !== null;
      node = walker.nextNode()
    ) {
      const parent = node.parentElement;
      if (parent === null || !visible(parent)) continue;
      if ((node.textContent ?? "").trim() === "") continue;
      if (parent.closest(".doc, .sc-card, .sc-scan, .ui-kpi-value") !== null)
        continue;
      const size = parseFloat(getComputedStyle(parent).fontSize);
      if (scale.has(Math.round(size * 100) / 100)) continue;
      const problem = `text size ${String(size)}px is not on the scale in ${describe(parent)}`;
      if (sized.has(problem)) continue;
      sized.add(problem);
      problems.push(problem);
    }
  }

  // 9. One page header (UI standard UX-01 and UX-08, DL-389): the page draws one header, which
  //    holds the screen's one <h1>, the page title. The header is the first thing in the page:
  //    only the global notice and a Back link are above the title. A picture drawn beside the
  //    title (the initials of an employee profile, DL-360) is not above it.
  const headProblems: string[] = [];
  if (view.id === "shell-view") {
    const heads = [
      ...view.querySelectorAll<HTMLElement>("header.ui-pagehead"),
    ].filter(visible);
    const titles = [...view.querySelectorAll<HTMLElement>("h1")].filter(
      visible,
    );
    const head = heads[0];
    const title = titles[0];
    if (head === undefined || heads.length !== 1)
      headProblems.push(`${String(heads.length)} page headers, not one`);
    if (title === undefined || titles.length !== 1)
      headProblems.push(
        `${String(titles.length)} <h1>, not one: ${titles.map(describe).join(", ")}`,
      );
    else if (head?.contains(title) !== true || title.id !== "page-title")
      headProblems.push(
        `the <h1> is not the page header's title: ${describe(title)}`,
      );
    const top = head?.getBoundingClientRect().top ?? 0;
    for (
      let el: Element | null = head ?? null;
      el !== null && el !== view;
      el = el.parentElement
    )
      for (
        let before = el.previousElementSibling;
        before !== null;
        before = before.previousElementSibling
      )
        if (
          visible(before) &&
          before.getBoundingClientRect().bottom <= top + 1 &&
          !before.classList.contains("global-status") &&
          !before.classList.contains("ui-crumb")
        )
          headProblems.push(`above the page header: ${describe(before)}`);
  }
  return headOnly ? headProblems : [...problems, ...headProblems];
}

/** 5b. Card grids (UI standard UX-21 to UX-23, DL-388; audit SHL-09, SHL-10, SHL-11). Runs in
 *  the page. A grid of number cards (.ui-kpis) measures its own width, not the window's: 4 cards
 *  a row when the grid is 920 px wide or more, 2 under it, never 3 or 5. Every row but the last
 *  holds that many cards, the last row no more, and the last row starts at the grid's left
 *  edge. All the cards of a grid have one width and one height, and no card stretches: each is
 *  one quarter of the grid from 920 px and one half under it, less the gaps (review R1-01).
 *  1 px is allowed. It runs on every screen, the head-only ones too. */
function cardGrids(): string[] {
  const problems: string[] = [];
  const view = document.getElementById("shell-view") ?? document.body;
  const visible = (el: Element): boolean => {
    if (el.closest("[hidden]") !== null) return false;
    const folded = el.closest("details:not([open])");
    if (folded !== null && el.closest("summary")?.parentElement !== folded)
      return false;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const box = el.getBoundingClientRect();
    return box.width > 1 && box.height > 1;
  };
  const name = (el: Element): string => {
    const cls = el.getAttribute("class");
    return `<${el.tagName.toLowerCase()}${cls ? ` class="${cls}"` : ""}>`;
  };
  const px = (value: number) => String(Math.round(value));
  for (const grid of view.querySelectorAll<HTMLElement>(".ui-kpis")) {
    if (!visible(grid)) continue;
    const boxes = [...grid.children]
      .filter(
        (child): child is HTMLElement =>
          child instanceof HTMLElement && visible(child),
      )
      .map((card) => card.getBoundingClientRect());
    if (boxes.length === 0) continue;
    // The grid's own width: its content box, which a container query measures.
    const style = getComputedStyle(grid);
    const padLeft = parseFloat(style.paddingLeft);
    const width = grid.clientWidth - padLeft - parseFloat(style.paddingRight);
    const left =
      grid.getBoundingClientRect().left +
      parseFloat(style.borderLeftWidth) +
      padLeft;
    const columns = width >= 920 ? 4 : 2;
    // R1-01 (UX-22): no card stretches. A card is one quarter of the grid from 920 px (one of
    // four tracks) and one half under it (two tracks and the gap between them), less the gaps:
    // (width − (columns − 1) × gap) / columns. The gap is the grid's own (12 px, or 10 and 8 px
    // in the fitted look).
    const gap = parseFloat(style.columnGap);
    const share =
      (width - (columns - 1) * (Number.isNaN(gap) ? 0 : gap)) / columns;
    const stretched = boxes.find((box) => Math.abs(box.width - share) > 1);
    if (stretched !== undefined)
      problems.push(
        `card grid ${name(grid)} ${px(width)} px wide: a card ${px(stretched.width)} px wide, not one ${columns === 4 ? "quarter" : "half"} of the grid (${px(share)} px) (UX-22)`,
      );
    // The rows, by the top edge of their cards.
    const rows: DOMRect[][] = [];
    for (const box of boxes) {
      const row = rows.find(
        (items) => Math.abs((items[0]?.top ?? 0) - box.top) <= 1,
      );
      if (row === undefined) rows.push([box]);
      else row.push(box);
    }
    rows.sort((a, b) => (a[0]?.top ?? 0) - (b[0]?.top ?? 0));
    const counts = rows.map((row) => row.length);
    const last = rows[rows.length - 1] ?? [];
    if (
      counts.slice(0, -1).some((count) => count !== columns) ||
      last.length > columns
    )
      problems.push(
        `card grid ${name(grid)} ${px(width)} px wide: rows of ${counts.join(", ")} cards, not ${String(columns)} in a row (UX-21)`,
      );
    const start = Math.min(...last.map((box) => box.left));
    if (Math.abs(start - left) > 1)
      problems.push(
        `card grid ${name(grid)}: the last row starts ${px(start - left)} px from the grid's left edge, not at it (UX-22)`,
      );
    const widths = boxes.map((box) => box.width);
    if (Math.max(...widths) - Math.min(...widths) > 1)
      problems.push(
        `card grid ${name(grid)}: cards ${px(Math.min(...widths))} to ${px(Math.max(...widths))} px wide, not one width (UX-22)`,
      );
    const heights = boxes.map((box) => box.height);
    if (Math.max(...heights) - Math.min(...heights) > 1)
      problems.push(
        `card grid ${name(grid)}: cards ${px(Math.min(...heights))} to ${px(Math.max(...heights))} px tall, not one height (UX-23)`,
      );
  }
  return problems;
}

async function contrast(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page })
    .include("#shell-view")
    .include("#shell-nav")
    // U9 (DL-303): the Invoice page is the server's printed paper in a frame where no script
    // runs, so axe cannot work inside it; its colours are the owner's approved template.
    .exclude("iframe.ui-docframe")
    .withRules(["color-contrast"])
    .analyze();
  return results.violations.flatMap((violation) =>
    violation.nodes.map(
      (node) =>
        `contrast under 4.5:1: ${node.target.join(" ")} — ${node.failureSummary?.split("\n")[1] ?? violation.help}`,
    ),
  );
}

test.beforeAll(() => {
  mkdirSync(SHOTS, { recursive: true });
});

/** Opens a screen on the recorded server answers, with what the device remembers. */
async function open(
  page: Page,
  screen: Screen,
  storage: Readonly<Record<string, string>> | undefined = screen.storage,
): Promise<void> {
  await replay(page, screen.fixture, screen.clock);
  // A screen whose made-up data is for one day opens on that day.
  if (screen.clock !== undefined)
    await page.clock.setFixedTime(new Date(screen.clock));
  if (storage !== undefined)
    await page.addInitScript((entries: Record<string, string>) => {
      for (const [key, value] of Object.entries(entries))
        window.localStorage.setItem(key, value);
      // UX-57 (DL-406): the language switch is off in the app; only a Khmer check turns it on.
      if (entries["chetana.language"] === "km")
        Object.assign(window, { chetanaLanguageSwitch: true });
    }, storage);
  await page.goto(`/${screen.hash}`);
}

for (const screen of SCREENS) {
  for (const [width, height] of SIZES) {
    test(`${screen.name} at ${String(width)}×${String(height)}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await open(page, screen);
      await expect(page.getByText(screen.ready).first()).toBeVisible({
        timeout: 30_000,
      });
      if (screen.open === "menu") {
        // The ☰ button shows on a phone or tablet only; a desktop has the menu beside the page.
        const menuButton = page.getByRole("button", {
          name: "Menu",
          exact: true,
        });
        if (await menuButton.isVisible()) {
          await menuButton.click();
          await expect(
            page.getByRole("button", { name: "Close the menu", exact: true }),
          ).toBeVisible();
        }
      }
      // The pages draw their data in a few steps; let the last one settle.
      await page.waitForTimeout(600);
      await page.screenshot({
        path: join(
          SHOTS,
          `${screen.name}-${String(width)}x${String(height)}.png`,
        ),
        fullPage: true,
      });
      const headOnly = screen.only === "head";
      const problems = [
        ...(await page.evaluate(audit, [width, headOnly] as [number, boolean])),
        // 5b runs on the head-only screens too (T03b): their card grids are measured as well.
        ...(await page.evaluate(cardGrids)),
        ...(headOnly ? [] : await contrast(page)),
      ];
      expect(
        problems,
        `${screen.name} at ${String(width)}×${String(height)}:\n${problems.join("\n")}`,
      ).toEqual([]);
    });
  }
}

// 10. One title line (UI standard UX-01 and UX-02, DL-389). The title is on the first line of
//     its header at one height on every page, and a button beside it is centred on that line:
//     Payments (a button beside the title), Home (on a phone its buttons go under the title),
//     Utilities (no button), Expense requests (a line under the title) and one Lease (a record:
//     Back above the title, a badge beside it). A Khmer button is a part of a pixel taller than
//     an English one, so 1 px is allowed. K10 (UX-01, UX-32): the header starts at one distance
//     under the top bar on every one of these pages and on Bank and cash, fitted look or not,
//     also at 1920×1080 and 1440×1100, where the two Ledger tabs got 10 and 16 px; 1 px allowed.
const TITLE_LINE = [
  "payments",
  "home",
  "utilities",
  "ledger-expense-requests",
  "lease-details",
  "ledger-bank-cash",
];
for (const language of ["en", "km"])
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [1920, 1080],
    [1440, 1100],
  ] as const)
    test(`title line, ${language} at ${String(width)}×${String(height)}`, async ({
      browser,
      baseURL,
    }) => {
      const tops: number[] = [];
      const heads: number[] = [];
      const problems: string[] = [];
      for (const name of TITLE_LINE) {
        const screen = SCREENS.find((item) => item.name === name);
        if (screen === undefined) throw new Error(`no screen ${name}`);
        // A browser of its own for each screen: what one screen leaves on the device (the time
        // of the last use, by its own clock) would sign the next one out.
        const context = await browser.newContext({
          baseURL,
          ignoreHTTPSErrors: true,
          viewport: { width, height },
        });
        const page = await context.newPage();
        await open(page, screen, { "chetana.language": language });
        const title = page.locator("header.ui-pagehead:visible #page-title");
        await expect(title).toBeVisible({ timeout: 30_000 });
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(600);
        const found = await title.evaluate((el) => {
          const head = el.closest("header");
          const row = head?.querySelector(".ui-pagehead-row");
          // The first line of the title: the top of its box without the space the box keeps
          // above the text, and one line high. The box of the letters themselves differs
          // between Khmer and Latin letters, so it is not used.
          const style = getComputedStyle(el);
          const top =
            el.getBoundingClientRect().top + parseFloat(style.paddingTop);
          const line = { top, bottom: top + parseFloat(style.lineHeight) };
          const middle = (box: { top: number; bottom: number }) =>
            (box.top + box.bottom) / 2;
          const button = [
            ...(head?.querySelectorAll(".ui-pagehead-actions .ui-btn") ?? []),
          ]
            .map((item) => item.getBoundingClientRect())
            .find((box) => box.height > 0 && box.top < line.bottom);
          const back = head?.querySelector(".ui-crumb");
          // K10: how far the header starts under the bottom of the top bar.
          const bar = document.querySelector(".shell-topbar");
          return {
            top: line.top - (row?.getBoundingClientRect().top ?? 0),
            head:
              (head?.getBoundingClientRect().top ?? 0) -
              (bar?.getBoundingClientRect().bottom ?? 0),
            // A button on the title's line: how far its middle is from the middle of the line.
            button: button === undefined ? 0 : middle(button) - middle(line),
            backUnder:
              back !== null &&
              back !== undefined &&
              back.getBoundingClientRect().bottom > line.top + 1,
          };
        });
        tops.push(found.top);
        heads.push(found.head);
        if (Math.abs(found.button) > 1)
          problems.push(
            `${name}: the button is ${String(found.button)} px off the middle of the title line`,
          );
        if (found.backUnder)
          problems.push(`${name}: the Back link is not above the title`);
        await context.close();
      }
      if (Math.max(...tops) - Math.min(...tops) > 1)
        problems.push(
          `title under the top of its row: ${TITLE_LINE.map((name, at) => `${name} ${String(tops[at])} px`).join(", ")}`,
        );
      // K10: the header under the top bar. Screen A is the lowest, screen B the highest.
      const tenth = (value: number) => String(Math.round(value * 10) / 10);
      const lowest = Math.max(...heads);
      const highest = Math.min(...heads);
      if (lowest - highest > 1)
        problems.push(
          `header under the top bar, ${language} at ${String(width)}×${String(height)}: ${TITLE_LINE[heads.indexOf(lowest)] ?? "?"} ${tenth(lowest)} px, ${TITLE_LINE[heads.indexOf(highest)] ?? "?"} ${tenth(highest)} px, a difference of ${tenth(lowest - highest)} px (1 px allowed); all: ${TITLE_LINE.map((name, at) => `${name} ${tenth(heads[at] ?? 0)} px`).join(", ")}`,
        );
      expect(problems, problems.join("\n")).toEqual([]);
    });

/** 14. The section cards of the HR overview (T07; UI standard UX-33 and UX-37, DL-388). Runs in
 *  the page. The four cards are found by their titles, and the grid is the box that holds them,
 *  so the check does not depend on a class name. 1 px is allowed. */
function overviewCards(desktop: boolean): string[] {
  const problems: string[] = [];
  const px = (value: number) => String(Math.round(value));
  const cards = ["needs", "today", "pay", "coming"].flatMap((part) => {
    const el = document.querySelector<HTMLElement>(
      `section[aria-labelledby="hr-ov-${part}"]`,
    );
    if (el === null) {
      problems.push(`the card "${part}" is not on the page`);
      return [];
    }
    // The title without the count or the date beside it.
    const title = el.querySelector("h2")?.firstChild?.textContent?.trim();
    return [{ el, name: title ?? part, box: el.getBoundingClientRect() }];
  });
  const grid = cards[0]?.el.parentElement ?? null;
  if (grid === null) return problems;
  if (cards.some((card) => card.el.parentElement !== grid))
    problems.push("the section cards are not in one grid (UX-33)");

  // The width of each card, against the grid's content box less the grid's own gap.
  const style = getComputedStyle(grid);
  const inner =
    grid.clientWidth -
    parseFloat(style.paddingLeft) -
    parseFloat(style.paddingRight);
  const gap = parseFloat(style.columnGap);
  const share = desktop ? (inner - (Number.isNaN(gap) ? 0 : gap)) / 2 : inner;
  for (const card of cards)
    if (Math.abs(card.box.width - share) > 1)
      problems.push(
        `"${card.name}" is ${px(card.box.width)} px wide, not ${desktop ? "one half" : "the full width"} of the grid (${px(share)} px) (UX-33)`,
      );

  // The rows, by the top edge of their cards.
  const rows: (typeof cards)[] = [];
  for (const card of cards) {
    const row = rows.find(
      (items) => Math.abs((items[0]?.box.top ?? 0) - card.box.top) <= 1,
    );
    if (row === undefined) rows.push([card]);
    else row.push(card);
  }
  const perRow = desktop ? 2 : 1;
  if (rows.some((row) => row.length !== perRow))
    problems.push(
      `rows of ${rows.map((row) => String(row.length)).join(", ")} cards, not ${String(perRow)} in a row (UX-33)`,
    );
  rows.forEach((row, at) => {
    const heights = row.map((card) => card.box.height);
    if (Math.max(...heights) - Math.min(...heights) > 1)
      problems.push(
        `row ${String(at + 1)}: ${row.map((card) => `"${card.name}" ${px(card.box.height)} px`).join(" and ")} tall, not one height (UX-33)`,
      );
  });

  // The card titles and the labels in the cards. Buttons are not measured.
  if (grid.querySelector("h3") === null)
    problems.push("no label (h3) in the cards, so UX-37 is not measured");
  for (const label of grid.querySelectorAll<HTMLElement>("h2, h3")) {
    const { textTransform, letterSpacing } = getComputedStyle(label);
    const spacing = parseFloat(letterSpacing);
    if (
      textTransform !== "none" ||
      (!Number.isNaN(spacing) && Math.abs(spacing) > 0)
    )
      problems.push(
        `label "${label.firstChild?.textContent?.trim() ?? ""}": text-transform ${textTransform}, letter-spacing ${letterSpacing} (UX-37)`,
      );
  }
  return problems;
}

for (const language of ["en", "km"])
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [1023, 768],
    [390, 844],
  ] as const)
    test(`overview cards, hr-overview, ${language} at ${String(width)}×${String(height)}`, async ({
      page,
    }) => {
      const screen = SCREENS.find((item) => item.name === "hr-overview");
      if (screen === undefined) throw new Error("no screen hr-overview");
      await page.setViewportSize({ width, height });
      await open(page, screen, { "chetana.language": language });
      await expect(
        page.locator('section[aria-labelledby="hr-ov-coming"]'),
      ).toBeVisible({ timeout: 30_000 });
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(600);
      const problems = await page.evaluate(overviewCards, width >= 1024);
      expect(
        problems,
        `overview cards, hr-overview, ${language} at ${String(width)}×${String(height)}:\n${problems.join("\n")}`,
      ).toEqual([]);
    });

// 15. The top row of each Attendance view's card (T07c; UI standard UX-34, DL-388). The title
//     stands at least 12 px inside the card. From 640 px the first group of controls ends as far
//     from the card's right edge as the title starts from its left edge, and from 1024 px it is
//     on the title's line. The shift switch of the Daily sheet (a drop-down list on a phone) is
//     on a row of its own under both. The note under the title (Overtime, QR locations) starts
//     where the title starts. 1 px is allowed.
interface TopRow {
  screen: string;
  /** The id of the card's title. */
  heading: string;
  /** How many buttons the first group holds, so a missing button cannot make the check pass. */
  buttons: number;
  shift?: true;
  note?: true;
}
const TOP_ROWS: readonly TopRow[] = [
  { screen: "hr-attendance", heading: "hr-ad", buttons: 2, shift: true },
  { screen: "hr-attendance-week", heading: "hr-aw", buttons: 2 },
  {
    screen: "hr-attendance-overtime",
    heading: "hr-ao",
    buttons: 3,
    note: true,
  },
  { screen: "hr-attendance-month", heading: "hr-am", buttons: 2 },
  { screen: "hr-attendance-places", heading: "hr-aq", buttons: 0, note: true },
];

/** Runs in the page. The card is found by its title's id and the controls by what they are and
 *  where they are drawn, so the check does not depend on a class name. */
function cardTopRow([row, width]: [TopRow, number]): string[] {
  const problems: string[] = [];
  const px = (value: number) => String(Math.round(value));
  const title = document.getElementById(row.heading);
  const card = title?.closest("section") ?? null;
  if (title === null || card === null)
    return [`no card with the title #${row.heading}`];
  const table = card.querySelector("table");
  if (table === null) return ["no table in the card"];
  const drawn = (el: Element): boolean => {
    const box = el.getBoundingClientRect();
    return (
      box.width > 1 &&
      box.height > 1 &&
      getComputedStyle(el).visibility !== "hidden"
    );
  };
  const edge = card.getBoundingClientRect();
  // Where the words start, not their box: a box may hold padding of its own.
  const wordsFromLeft = (el: Element): number => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const lefts = [...range.getClientRects()]
      .filter((box) => box.width > 0)
      .map((box) => box.left);
    return Math.min(...lefts) - edge.left;
  };

  // The title inside the card.
  const head = title.getBoundingClientRect();
  const left = wordsFromLeft(title);
  const top = head.top - edge.top;
  if (left < 12 - 1)
    problems.push(
      `the title is ${px(left)} px from the card's left edge, not 12 or more (UX-34)`,
    );
  if (top < 12 - 1)
    problems.push(
      `the title is ${px(top)} px from the card's top edge, not 12 or more (UX-34)`,
    );

  // The controls above the table: a pressed button or a drop-down list is the shift switch.
  const controls = [
    ...card.querySelectorAll<HTMLElement>("button, select"),
  ].filter(
    (el) =>
      drawn(el) &&
      (el.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING) !==
        0,
  );
  const isSwitch = (el: HTMLElement) =>
    el instanceof HTMLSelectElement || el.hasAttribute("aria-pressed");
  const group = controls
    .filter((el) => !isSwitch(el))
    .map((el) => el.getBoundingClientRect());
  const shift = controls
    .filter(isSwitch)
    .map((el) => el.getBoundingClientRect());
  if (group.length !== row.buttons)
    problems.push(
      `${String(group.length)} buttons in the first group, not ${String(row.buttons)}`,
    );
  if (group.length > 0 && width >= 640) {
    const right = edge.right - Math.max(...group.map((box) => box.right));
    if (Math.abs(right - left) > 1)
      problems.push(
        `the controls end ${px(right)} px from the card's right edge, the title starts ${px(left)} px from its left edge (UX-34)`,
      );
  }
  if (
    width >= 1024 &&
    group.some((box) => box.top >= head.bottom || box.bottom <= head.top)
  )
    problems.push("the controls are not on the title's line (UX-34)");

  // The second group: a row of its own, under the title and under the first group.
  if (row.shift === true) {
    if (shift.length === 0) problems.push("no shift switch in the card");
    else {
      const start = Math.min(...shift.map((box) => box.top));
      const end = Math.max(...group.map((box) => box.bottom));
      if (start < end - 1)
        problems.push(
          `the shift switch is on the same row as the day buttons: it starts ${px(end - start)} px above their bottom edge (UX-34)`,
        );
      if (start < head.bottom - 1)
        problems.push(
          `the shift switch is on the same row as the title: it starts ${px(head.bottom - start)} px above the title's bottom edge (UX-34)`,
        );
    }
  }

  // The note under the title is the card's first paragraph.
  if (row.note === true) {
    const note = [...card.querySelectorAll("p")].find(drawn);
    if (note === undefined) problems.push("no note under the title");
    else {
      const noteLeft = wordsFromLeft(note);
      if (Math.abs(noteLeft - left) > 1)
        problems.push(
          `the note under the title starts ${px(noteLeft)} px from the card's left edge, the title ${px(left)} px (UX-34)`,
        );
    }
  }
  return problems;
}

for (const language of ["en", "km"])
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1366, 650],
    // A narrow desktop window with the menu open beside the page (from 1081 px): ATR-01.
    [1100, 800],
    [768, 1024],
    [390, 844],
  ] as const) {
    const at = `${language} at ${String(width)}×${String(height)}`;
    test(`card top row, attendance, ${at}`, async ({ browser, baseURL }) => {
      const problems: string[] = [];
      for (const row of TOP_ROWS) {
        const screen = SCREENS.find((item) => item.name === row.screen);
        if (screen === undefined) throw new Error(`no screen ${row.screen}`);
        // A browser of its own for each view, as in check 10.
        const context = await browser.newContext({
          baseURL,
          ignoreHTTPSErrors: true,
          viewport: { width, height },
        });
        const page = await context.newPage();
        await open(page, screen, { "chetana.language": language });
        await expect(page.locator(`#${row.heading}`)).toBeVisible({
          timeout: 30_000,
        });
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(600);
        const found = await page.evaluate(cardTopRow, [row, width] as [
          TopRow,
          number,
        ]);
        problems.push(
          ...found.map((problem) => `${row.screen}, ${at}: ${problem}`),
        );
        await context.close();
      }
      expect(
        problems,
        `card top row, attendance, ${at}:\n${problems.join("\n")}`,
      ).toEqual([]);
    });
  }

// 11. The fitted look stays (K10 round 1, UX-32): on a laptop window of 1440×900, Expense
//     requests keeps its table in a box of its own that scrolls (the table fit's "ui-tscroll"),
//     and the page itself does not scroll, so the header stays on screen. The table box gets
//     what the window leaves under the head and over the parts under the table; under 240 px
//     (MIN_TABLE_HEIGHT in src/shell/tableFit.ts) the whole page scrolls instead.
test("fitted look, Expense requests at 1440×900", async ({ page }) => {
  const width = 1440;
  const height = 900;
  const screen = SCREENS.find(
    (item) => item.name === "ledger-expense-requests",
  );
  if (screen === undefined)
    throw new Error("no screen ledger-expense-requests");
  await page.setViewportSize({ width, height });
  await open(page, screen, { "chetana.language": "en" });
  await expect(page.getByText(screen.ready).first()).toBeVisible({
    timeout: 30_000,
  });
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(600);
  const found = await page.evaluate(() => {
    // The box the table fit chose as the page's main table, in either of its two looks.
    const box = document.querySelector<HTMLElement>(".ui-tscroll, .ui-tflow");
    const pageHeight = document.documentElement.scrollHeight;
    const boxHeight = box?.offsetHeight ?? 0;
    return {
      look:
        box === null
          ? "none (no fitted or flowing table box)"
          : box.classList.contains("ui-tscroll")
            ? "ui-tscroll"
            : "ui-tflow",
      pageHeight,
      // What the table box gets when the page fits the window: the window less everything
      // above and under the box.
      room: window.innerHeight - (pageHeight - boxHeight),
    };
  });
  const problems: string[] = [];
  if (found.look !== "ui-tscroll")
    problems.push(
      `the table does not scroll in its own box: the table box is ${found.look}, not ui-tscroll; the box would get ${String(found.room)} px, the floor is 240 px${found.room < 240 ? ` (${String(240 - found.room)} px short)` : ""}`,
    );
  if (found.pageHeight > height + 1)
    problems.push(
      `the whole page scrolls: it is ${String(found.pageHeight)} px tall in a ${String(height)} px window (${String(found.pageHeight - height)} px more), so the header leaves the screen`,
    );
  expect(
    problems,
    `fitted look lost, ledger-expense-requests, en at ${String(width)}×${String(height)}:\n${problems.join("\n")}`,
  ).toEqual([]);
});

// 13. The Supplier bills table (T19, UX-47): on a desktop window every column of the table shows,
//     uncut. The table slides sideways in its own box, so check 1 (the page) and check 3 (text
//     cut in a box that does not scroll) cannot see a table wider than that box. At rest the
//     table is not wider than its box, and every heading and cell of its seven columns is inside
//     the box, left and right; 1 px is allowed. The payment line of the part-paid bill SB270043,
//     its "Reverse payment" button and a "Pay" button for each bill are still there, so taking
//     content away cannot make the check pass.
const BILLS_LABELS = {
  en: { reverse: "Reverse payment", pay: "Pay" },
  km: { reverse: "បញ្ច្រាសការបង់", pay: "បង់" },
} as const;
for (const language of ["en", "km"] as const)
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
  ] as const) {
    const title = `supplier bills table, ${language} at ${String(width)}×${String(height)}`;
    test(title, async ({ page }) => {
      const screen = SCREENS.find((item) => item.name === "ledger-bills");
      if (screen === undefined) throw new Error("no screen ledger-bills");
      await page.setViewportSize({ width, height });
      await open(page, screen, { "chetana.language": language });
      const box = page.locator(
        'section[aria-labelledby="sb-list"] .ui-tablewrap',
      );
      await expect(box).toBeVisible({ timeout: 30_000 });
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(600);
      const problems = await box.evaluate((wrap, labels) => {
        const found: string[] = [];
        const table = wrap.querySelector("table");
        if (table === null) return ["no table in the box"];
        const px = (value: number) => String(Math.round(value));
        const textOf = (el: Element) =>
          el.textContent.trim().replace(/\s+/g, " ");
        const drawn = (el: Element | undefined): boolean => {
          if (el === undefined) return false;
          const rect = el.getBoundingClientRect();
          return (
            rect.width > 1 &&
            rect.height > 1 &&
            getComputedStyle(el).visibility !== "hidden"
          );
        };

        // The table against the part of its box a person sees, without a scroll bar.
        const tableWidth = table.getBoundingClientRect().width;
        const left = wrap.getBoundingClientRect().left + wrap.clientLeft;
        const right = left + wrap.clientWidth;
        const headings = [...(table.tHead?.rows[0]?.cells ?? [])];
        const rows = [...table.rows];
        const cut = headings
          .filter((_, column) =>
            rows.some((row) => {
              const rect = row.cells[column]?.getBoundingClientRect();
              return (
                rect !== undefined &&
                (rect.left < left - 1 || rect.right > right + 1)
              );
            }),
          )
          .map(textOf);
        const wide: string[] = [];
        if (tableWidth > wrap.clientWidth + 1)
          wide.push(
            `the table is ${px(tableWidth - wrap.clientWidth)} px wider than its box (${px(tableWidth)} px in ${px(wrap.clientWidth)} px)`,
          );
        if (cut.length > 0) wide.push(`cut or out of view: ${cut.join(", ")}`);
        if (wide.length > 0) found.push(wide.join("; "));

        // Nothing was taken away to make the table fit.
        const uneven = rows.find((row) => row.cells.length !== 7);
        if (headings.length !== 7 || uneven !== undefined)
          found.push(
            `not seven columns: ${String(headings.length)} headings${uneven === undefined ? "" : `, and a row of ${String(uneven.cells.length)} cells`}`,
          );
        const bills = [...(table.tBodies[0]?.rows ?? [])];
        const paidBill = bills.find((row) => textOf(row).includes("SB270043"));
        const payment = [...(paidBill?.querySelectorAll("span") ?? [])].find(
          (el) =>
            textOf(el).includes("$150.00") && textOf(el).includes("JE270871"),
        );
        if (!drawn(payment))
          found.push("the payment line of SB270043 is not shown");
        const button = (row: Element | undefined, label: string) =>
          [...(row?.querySelectorAll("button") ?? [])].find(
            (el) => textOf(el) === label,
          );
        if (!drawn(button(paidBill, labels.reverse)))
          found.push(`no "${labels.reverse}" button on SB270043`);
        const noPay = bills.filter((row) => !drawn(button(row, labels.pay)));
        if (noPay.length > 0)
          found.push(
            `no "${labels.pay}" button on ${String(noPay.length)} of ${String(bills.length)} bills`,
          );
        return found;
      }, BILLS_LABELS[language]);
      expect(problems, `${title}: ${problems.join("\n")}`).toEqual([]);
    });
  }

// 21. A supplier bill that waits for the Owner (T48, UX-45, UX-47). The recorded waiting list is
//     empty, so the check puts two made-up records in its answer: a bill to pay later, and an
//     expense paid at once, which belongs on Expenses only. The bill is the first row of Still to
//     pay: seven cells, no button, and the mark "Waiting for the Owner". The three cards read the
//     same as without it. On a desktop window the table is not wider than its box; on a phone the
//     page does not slide sideways. The mark is whole and nothing covers it, on a phone after the
//     table is slid to it. 1 px is allowed.
const WAITING_SUPPLIER_BILL = {
  id: "00000000-0000-4000-8000-000000000021",
  expense_date: "2027-09-22",
  account_code: "6050",
  account_name: "Repairs and maintenance",
  account_name_km: "ការជួសជុល និងថែទាំ",
  description: "AL-0955",
  amount_cents: 180_000,
  paid_from_code: null,
  paid_from_name: null,
  paid_from_name_km: null,
  supplier_name: "Angkor Lift Service",
  bill_number: "AL-0955",
  due_date: "2027-10-22",
  unit_number: null,
  created_at: "2027-09-22T03:12:00Z",
  created_by: "00000000-0000-4000-8000-000000000022",
  created_by_name: "Chan Dara",
  status: "WAITING",
  decision_note: null,
  decided_at: null,
  decided_by_name: null,
  expense_number: null,
  photo_ids: [],
  no_bill_reason: "Made-up bill of check 21",
};
const WAITING_PAID_AT_ONCE = {
  ...WAITING_SUPPLIER_BILL,
  id: "00000000-0000-4000-8000-000000000023",
  description: "KA-3320",
  bill_number: "KA-3320",
  supplier_name: "Khmer Air Cool",
  due_date: null,
  paid_from_code: "1020",
  paid_from_name: "ABA Bank · USD account",
};
const WAITING_MARK = {
  en: "Waiting for the Owner",
  km: "រង់ចាំម្ចាស់",
} as const;

/** Runs in the page: what is wrong with the row of the waiting bill. Slides the table to its mark. */
function waitingBill({
  bill,
  paidAtOnce,
  mark,
  desktop,
}: {
  bill: string;
  paidAtOnce: string;
  mark: string;
  desktop: boolean;
}): string[] {
  const problems: string[] = [];
  const px = (value: number) => String(Math.round(value));
  const textOf = (el: Element) => el.textContent.trim().replace(/\s+/g, " ");
  const pageWidth = Math.max(
    document.documentElement.scrollWidth,
    document.body.scrollWidth,
  );
  if (pageWidth > window.innerWidth + 1)
    problems.push(
      `the page slides sideways: it is ${px(pageWidth)} px wide in a ${px(window.innerWidth)} px window`,
    );
  const wrap = document.querySelector<HTMLElement>(
    'section[aria-labelledby="sb-list"] .ui-tablewrap',
  );
  const table = wrap?.querySelector("table") ?? null;
  if (wrap === null || table === null)
    return [...problems, "no table of supplier bills on the page"];
  const tableWidth = table.getBoundingClientRect().width;
  if (desktop && tableWidth > wrap.clientWidth + 1)
    problems.push(
      `the table is ${px(tableWidth - wrap.clientWidth)} px wider than its box (${px(tableWidth)} px in ${px(wrap.clientWidth)} px)`,
    );
  const rows = [...(table.tBodies[0]?.rows ?? [])];
  if (rows.some((row) => textOf(row).includes(paidAtOnce)))
    problems.push(`the expense paid at once, ${paidAtOnce}, is on the page`);
  const waiting = rows.filter((row) => textOf(row).includes(bill));
  const [row] = waiting;
  if (row === undefined)
    return [...problems, "the waiting bill is not on the page"];
  if (waiting.length > 1)
    problems.push(`the waiting bill has ${String(waiting.length)} rows, not 1`);
  if (rows[0] !== row)
    problems.push("the waiting bill is not the first row of the list");
  if (row.cells.length !== 7)
    problems.push(
      `the row of the waiting bill has ${String(row.cells.length)} cells, not 7`,
    );
  const buttons = [...row.querySelectorAll("button")].map(textOf);
  if (buttons.length > 0)
    problems.push(`the waiting bill has a button: ${buttons.join(", ")}`);

  const chip = [...row.querySelectorAll<HTMLElement>(".ui-chip")].find(
    (el) => textOf(el) === mark,
  );
  if (chip === undefined)
    return [...problems, `the waiting bill has no mark "${mark}"`];
  chip.scrollIntoView({
    block: "center",
    inline: "nearest",
    behavior: "instant",
  });
  const rect = chip.getBoundingClientRect();
  const left = wrap.getBoundingClientRect().left + wrap.clientLeft;
  const right = Math.min(left + wrap.clientWidth, window.innerWidth);
  if (
    rect.width <= 1 ||
    rect.height <= 1 ||
    rect.left < left - 1 ||
    rect.right > right + 1 ||
    chip.scrollWidth > chip.clientWidth + 1
  )
    problems.push(
      `the mark "${mark}" is not whole: it is drawn from ${px(rect.left)} to ${px(rect.right)} px, and the table's box shows ${px(left)} to ${px(right)} px`,
    );
  const middle = (rect.top + rect.bottom) / 2;
  const covered = [
    rect.left + 4,
    (rect.left + rect.right) / 2,
    rect.right - 4,
  ].some((x) => {
    const hit = document.elementFromPoint(x, middle);
    return hit === null || !chip.contains(hit);
  });
  if (covered) problems.push(`the mark "${mark}" is covered`);
  return problems;
}

for (const language of ["en", "km"] as const)
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [390, 844],
  ] as const) {
    const size = `${String(width)}×${String(height)}`;
    const title = `waiting supplier bill, ${language} at ${size}`;
    test(title, async ({ page }) => {
      const desktop = width >= 1024;
      const screen = SCREENS.find((item) => item.name === "ledger-bills");
      if (screen === undefined) throw new Error("no screen ledger-bills");
      await page.setViewportSize({ width, height });
      await open(page, screen, { "chetana.language": language });
      await tableDrawn(page);
      const cards = () =>
        page
          .locator("#shell-view .ui-kpis button:visible")
          .evaluateAll((all) =>
            all.map((card) => card.getAttribute("aria-label") ?? "no name"),
          );
      const before = await cards();
      await reopenWith(page, screen, "/ledger/expense-holds", () => [
        WAITING_SUPPLIER_BILL,
        WAITING_PAID_AT_ONCE,
      ]);
      const after = await cards();
      const shot = async (state: string) => {
        await page.screenshot({
          path: join(
            SHOTS,
            `waiting-supplier-bill-${language}-${String(width)}x${String(height)}-${state}.png`,
          ),
          fullPage: true,
        });
      };
      await shot("rest");
      const problems = await page.evaluate(waitingBill, {
        bill: WAITING_SUPPLIER_BILL.bill_number,
        paidAtOnce: WAITING_PAID_AT_ONCE.bill_number,
        mark: WAITING_MARK[language],
        desktop,
      });
      if (!desktop) await shot("slid");
      if (before.length !== 3)
        problems.unshift(
          `the check proves nothing here: ${String(before.length)} cards, not 3`,
        );
      if (after.join(" / ") !== before.join(" / "))
        problems.push(
          `the cards changed with the waiting bill: "${after.join(" / ")}", not "${before.join(" / ")}"`,
        );
      expect(problems, `${title}: ${problems.join("\n")}`).toEqual([]);
    });
  }

// 22. The tables of Expenses, Fixed assets and Budget vs actual (T37, UX-47), as check 13 does for
//     Supplier bills: on a desktop window of 1440×900 and 1366×768, in English and Khmer, the page
//     has one table box, the table at rest is not wider than that box, and every heading and every
//     cell (not a section cell over several columns) is inside the box, left and right; 1 px is
//     allowed. Nothing is taken away to make it fit: Expenses still shows the number and the date
//     of each of its 7 rows, the void line of EX270113 and a Void button on 6 rows; Fixed assets
//     has 7 headings and a button on each of its 5 rows; Budget vs actual has 9 headings and the
//     rows of the accounts 4010 and 6140.
interface FitTable {
  screen: string;
  /** How many column headings the table has (Expenses: not counted, its date may move). */
  headings: number | null;
}
const FIT_TABLES: readonly FitTable[] = [
  { screen: "ledger-expenses", headings: null },
  { screen: "ledger-fixed-assets", headings: 7 },
  { screen: "ledger-budget-vs-actual", headings: 9 },
];
/** The recorded expenses: number and date (dd/mm/yyyy). */
const FIT_EXPENSES = [
  ["EX270118", "21/09/2027"],
  ["EX270117", "20/09/2027"],
  ["EX270116", "17/09/2027"],
  ["EX270115", "15/09/2027"],
  ["EX270114", "12/09/2027"],
  ["EX270113", "08/09/2027"],
  ["EX270112", "08/09/2027"],
] as const;
const FIT_VOID = { en: "Void", km: "មោឃៈ" } as const;

/** Runs in the page, on the one table box: what is wider than the box, and what was taken away. */
function tableFits(
  wrap: HTMLElement,
  {
    screen,
    headings: wanted,
    expenses,
    voidLabel,
  }: {
    screen: string;
    headings: number | null;
    expenses: readonly (readonly [string, string])[];
    voidLabel: string;
  },
): string[] {
  const found: string[] = [];
  const table = wrap.querySelector("table");
  if (table === null) return ["no table in the box"];
  const px = (value: number) => String(Math.round(value));
  const textOf = (el: Element) => el.textContent.trim().replace(/\s+/g, " ");
  const drawn = (el: Element | undefined | null): boolean => {
    if (el === undefined || el === null) return false;
    const rect = el.getBoundingClientRect();
    return (
      rect.width > 1 &&
      rect.height > 1 &&
      getComputedStyle(el).visibility !== "hidden"
    );
  };

  // The table against the part of its box a person sees, without a scroll bar.
  wrap.scrollTo({ left: 0, top: 0, behavior: "instant" });
  const tableWidth = table.getBoundingClientRect().width;
  const left = wrap.getBoundingClientRect().left + wrap.clientLeft;
  const right = left + wrap.clientWidth;
  const outside = (el: Element) => {
    const rect = el.getBoundingClientRect();
    return rect.left < left - 1 || rect.right > right + 1;
  };
  const headRows = [...(table.tHead?.rows ?? [])];
  const headings = [...(headRows[headRows.length - 1]?.cells ?? [])];
  const cut = new Set<string>();
  for (const row of headRows)
    for (const cell of row.cells) if (outside(cell)) cut.add(textOf(cell));
  for (const body of table.tBodies)
    for (const row of body.rows)
      for (const cell of row.cells) {
        if (cell.colSpan > 1 || !outside(cell)) continue;
        const heading = headings[cell.cellIndex];
        cut.add(heading === undefined ? textOf(cell) : textOf(heading));
      }
  const wide: string[] = [];
  if (tableWidth > wrap.clientWidth + 1)
    wide.push(
      `the table is ${px(tableWidth - wrap.clientWidth)} px wider than its box (${px(tableWidth)} px in ${px(wrap.clientWidth)} px)`,
    );
  if (cut.size > 0) wide.push(`cut or out of view: ${[...cut].join(", ")}`);
  if (wide.length > 0) found.push(wide.join("; "));

  // Nothing was taken away to make the table fit.
  const rows = [...table.tBodies].flatMap((body) => [...body.rows]);
  if (screen === "ledger-expenses") {
    for (const [number, day] of expenses) {
      // By its first cell: the void line of EX270113 names EX270112 too.
      const first = (one: HTMLTableRowElement) => one.cells[0];
      const row = rows.find((one) => {
        const cell = first(one);
        return cell !== undefined && textOf(cell).startsWith(number);
      });
      if (row === undefined) {
        found.push(`the row of ${number} is not shown`);
        continue;
      }
      const date = [...row.querySelectorAll("*")].find(
        (el) => el.children.length === 0 && textOf(el) === day,
      );
      if (!drawn(date)) found.push(`the date ${day} of ${number} is not shown`);
    }
    const reason = "Typed twice; the right one is EX270112";
    const line = [...table.querySelectorAll("span")].find((el) =>
      textOf(el).includes(reason),
    );
    if (!drawn(line)) found.push(`the void line "${reason}" is not shown`);
    const voids = rows.filter((row) =>
      [...row.querySelectorAll("button.danger")].some(
        (button) => drawn(button) && textOf(button) === voidLabel,
      ),
    );
    if (voids.length !== 6)
      found.push(
        `${String(voids.length)} rows have a "${voidLabel}" button, not 6`,
      );
  } else {
    if (wanted !== null && headings.length !== wanted)
      found.push(`${String(headings.length)} headings, not ${String(wanted)}`);
    if (screen === "ledger-fixed-assets") {
      if (rows.length !== 5)
        found.push(`${String(rows.length)} rows of fixed assets, not 5`);
      const noButton = rows.filter(
        (row) => ![...row.querySelectorAll("button")].some(drawn),
      );
      if (noButton.length > 0)
        found.push(
          `no button on ${String(noButton.length)} of ${String(rows.length)} fixed assets`,
        );
    }
    if (screen === "ledger-budget-vs-actual")
      for (const code of ["4010", "6140"])
        if (!rows.some((row) => drawn(row) && textOf(row).includes(code)))
          found.push(`the row of account ${code} is not shown`);
  }
  return found;
}

for (const item of FIT_TABLES)
  for (const language of ["en", "km"] as const)
    for (const [width, height] of [
      [1440, 900],
      [1366, 768],
    ] as const) {
      const title = `ledger table fits, ${item.screen}, ${language} at ${String(width)}×${String(height)}`;
      test(title, async ({ page }) => {
        const screen = SCREENS.find((one) => one.name === item.screen);
        if (screen === undefined) throw new Error(`no screen ${item.screen}`);
        await page.setViewportSize({ width, height });
        await open(page, screen, { "chetana.language": language });
        await tableDrawn(page);
        const boxes = page.locator("#shell-view .ui-tablewrap:visible");
        const count = await boxes.count();
        const problems =
          count === 1
            ? await boxes.first().evaluate(tableFits, {
                screen: item.screen,
                headings: item.headings,
                expenses: FIT_EXPENSES,
                voidLabel: FIT_VOID[language],
              })
            : [`${String(count)} table boxes on the page, not 1`];
        expect(problems, `${title}: ${problems.join("\n")}`).toEqual([]);
      });
    }

// 12. Card grid on Home (T03; UX-21 to UX-23, DL-388). The owner saw 16 Home cards in rows of
//     5, 5, 3 and 3 at a desktop width (live check 12/12/2026); DL-388 asks for 4 a row. The
//     recorded Home draws all 16 cards (T09); if it ever draws fewer, its last card is copied
//     into the Home card grid until it holds 16. Then the card-grid check (5b) runs on the
//     page, in English and in Khmer.
const HOME_CARDS = 16;
for (const language of ["en", "km"])
  test(`card grid, home with 16 cards, ${language} at 1440×900`, async ({
    page,
  }) => {
    const width = 1440;
    const height = 900;
    const screen = SCREENS.find((item) => item.name === "home");
    if (screen === undefined) throw new Error("no screen home");
    await page.setViewportSize({ width, height });
    await open(page, screen, { "chetana.language": language });
    const grid = page.locator(".ui-kpis.ui-home-kpis:not(.ui-om)");
    await expect(grid).toBeVisible({ timeout: 30_000 });
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(600);
    const count = await grid.evaluate((el, wanted) => {
      const last = el.lastElementChild;
      while (last !== null && el.children.length < wanted)
        el.appendChild(last.cloneNode(true));
      return el.children.length;
    }, HOME_CARDS);
    const problems = await page.evaluate(cardGrids);
    if (count !== HOME_CARDS)
      problems.unshift(
        `the Home card grid holds ${String(count)} cards, not ${String(HOME_CARDS)}`,
      );
    expect(
      problems,
      `home at ${String(width)}×${String(height)}, ${language}, ${String(count)} cards:\n${problems.join("\n")}`,
    ).toEqual([]);
  });

// 12b. A test of check 5b itself (T03b; review R1-01, UX-22). A short grid whose cards stretch
//      over the whole row has one row, starts at the left and has cards of one width, so only
//      the measure against the grid's width can see it. The Home card grid keeps 2 of its
//      cards, which then share the row as a flex row (each about one half of it); check 5b
//      must name a card that is not one quarter of the grid.
test("card grid, a stretched card is caught, en at 1440×900", async ({
  page,
}) => {
  const width = 1440;
  const height = 900;
  const screen = SCREENS.find((item) => item.name === "home");
  if (screen === undefined) throw new Error("no screen home");
  await page.setViewportSize({ width, height });
  await open(page, screen, { "chetana.language": "en" });
  const grid = page.locator(".ui-kpis.ui-home-kpis:not(.ui-om)");
  await expect(grid).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(600);
  const count = await grid.evaluate((el) => {
    while (el.children.length > 2) el.lastElementChild?.remove();
    el.style.display = "flex";
    for (const card of el.children)
      if (card instanceof HTMLElement) {
        card.style.flex = "1";
        card.style.minWidth = "0";
      }
    return el.children.length;
  });
  const problems = await page.evaluate(cardGrids);
  const caught = problems.some((line) =>
    line.includes("not one quarter of the grid"),
  );
  expect(
    caught && count === 2,
    `check 5b did not see a stretched card (${String(count)} cards left in the Home card grid): ${problems.length === 0 ? "no problems returned" : problems.join("\n")}`,
  ).toBe(true);
});

// 16. Back on a phone while a save is running (T22e, UX-45). On a phone a form dialog is one step
//     of the browser history, and Back closes it. The person goes from Expense requests to
//     Supplier bills, pays SB270043, and the answer is held. Back, pressed twice, leaves the
//     dialog and the address as they are, and so does a Back of two steps at once, which passes
//     the page's own step too. Then the server answers 503: the dialog says it is not known if
//     this was saved and to press the same button again, its Pay button is on (T22h, DL-397), and
//     Back closes it. The next Back goes to Expense requests.
test("phone back while saving, Supplier bills, en at 390×844", async ({
  page,
}) => {
  const what = "phone back while saving";
  const from = SCREENS.find((item) => item.name === "ledger-expense-requests");
  const bills = SCREENS.find((item) => item.name === "ledger-bills");
  if (from === undefined || bills === undefined)
    throw new Error("no screen ledger-expense-requests or ledger-bills");
  await page.setViewportSize({ width: 390, height: 844 });
  // The app sends no save without a sign-in token; this one is made up.
  await page.addInitScript(() => {
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: () => "__Host-prm_csrf=made-up-token",
    });
  });
  await open(page, from, { "chetana.language": "en" });
  await expect(page.getByText(from.ready).first()).toBeVisible({
    timeout: 30_000,
  });

  let sent = 0;
  let answer: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(
    (url) => /\/ledger\/supplier-bills\/[^/]+\/payments$/.test(url.pathname),
    async (route) => {
      sent += 1;
      await answered;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: "{}",
      });
    },
  );

  await page.goto(`/${bills.hash}`);
  await page
    .locator('section[aria-labelledby="sb-list"] tbody tr')
    .filter({ hasText: "SB270043" })
    .getByRole("button", { name: "Pay", exact: true })
    .click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", {
    name: "Pay supplier bill SB270043",
  });
  await expect(dialog).toBeVisible();
  const pay = dialog.getByRole("button", { name: "Pay", exact: true });
  await pay.click();
  await expect
    .poll(() => sent, { message: `${what}: the payment was not sent` })
    .toBe(1);

  // Back, until the page has heard it and has drawn itself again.
  const back = (steps = 1) =>
    page.evaluate(
      (count) =>
        new Promise<void>((resolve) => {
          window.addEventListener(
            "popstate",
            () => {
              window.setTimeout(resolve, 300);
            },
            { once: true },
          );
          window.history.go(-count);
        }),
      steps,
    );
  const address = () => new URL(page.url()).hash;

  for (const press of ["Back", "a second Back"]) {
    await back();
    expect(
      await dialog.count(),
      `${what}: the Pay dialog is gone after ${press}, while its save is still running`,
    ).toBe(1);
    expect(
      address(),
      `${what}: the address changed after ${press}, while the save is still running`,
    ).toBe(bills.hash);
  }

  // Two steps at once: the dialog's own step and the page's step are both gone then.
  await back(2);
  const billsPage = page.locator('.shell-page[data-page="bills"]');
  const seen = (dialogOpen: boolean, pageShown: boolean, at: string) =>
    `the Pay dialog is ${dialogOpen ? "open" : "not on the screen"}, Supplier bills is ${pageShown ? "shown" : "hidden"}, the address is ${at}`;
  const now = seen(
    (await dialog.count()) === 1,
    await billsPage.isVisible(),
    address(),
  );
  const right = seen(true, true, bills.hash);
  expect(
    now,
    `${what}: after a Back of two steps at once, while the save is still running: ${now}; expected: ${right}`,
  ).toBe(right);

  answer();
  await expect(
    dialog.getByRole("alert"),
    `${what}: the Pay dialog does not say that the result is not known`,
  ).toContainText("it is not known if this was saved");
  // Soft, so one run names both: the sentence and the button.
  await expect
    .soft(
      dialog.getByRole("alert"),
      `${what}: the Pay dialog does not say to press the same button again`,
    )
    .toContainText("Press the same button again");
  await expect
    .soft(
      pay,
      `${what}: the Pay button is off after a save with no clear answer`,
    )
    .toBeEnabled();
  await back();
  await expect(
    dialog,
    `${what}: Back does not close the Pay dialog after the answer`,
  ).toHaveCount(0);
  expect(
    address(),
    `${what}: the address changed when Back closed the dialog`,
  ).toBe(bills.hash);
  expect(sent, `${what}: the payment was sent more than once`).toBe(1);
  await back();
  expect(
    address(),
    `${what}: the next Back, after the dialog closed, does not go to the page before`,
  ).toBe(from.hash);
});

// 17. A new expense request saved on a phone (T22e, UX-45). The app opens the page of the new
//     request in the same moment as the save ends, while the form still has its own step in the
//     browser history. That new address is not a Back, so the form must not put the list's address
//     over it. With no Back pressed, the request's own page shows, with its address; then one Back
//     goes to the list, and the form does not come back.
const NEW_REQUEST = {
  id: "00000000-0000-4000-8000-000000000099",
  request_number: "ER270099",
  kind: "REQUEST",
  status: "WAITING",
  requested_by: "00000000-0000-4000-8000-000000000001",
  requested_by_name: "Owner",
  account_code: "6050",
  account_name: "Repairs and maintenance",
  account_name_km: null,
  description: "Made-up request of check 17",
  reason: "Made-up request of check 17",
  amount_cents: 1200,
  original_currency: "USD",
  original_amount_minor: null,
  paid_how: "ADVANCE",
  paid_from_code: null,
  created_at: "2027-09-24T02:15:00Z",
  is_late: false,
  advance_late: false,
  owed_to_staff_cents: 0,
};

/** What the person has in front of them after the save, in words. */
function requestSeen(
  formOpen: boolean,
  pageShown: boolean,
  address: string,
): string {
  return `the form is ${formOpen ? "open" : "closed"}, the page of ${NEW_REQUEST.request_number} is ${pageShown ? "shown" : "not shown"}, the address is ${address}`;
}

/** Saves a new expense request at 390×844, with no Back, and waits until the page is still. With
 *  `historyLength` the browser always gives that number as the length of its history. Returns the
 *  list's screen and a look at what is on the screen now. */
async function saveNewRequest(
  page: Page,
  what: string,
  historyLength?: number,
): Promise<{ list: Screen; now: () => Promise<string> }> {
  const list = SCREENS.find((item) => item.name === "ledger-expense-requests");
  if (list === undefined) throw new Error("no screen ledger-expense-requests");
  await page.setViewportSize({ width: 390, height: 844 });
  // The app sends no save without a sign-in token; this one is made up.
  await page.addInitScript(() => {
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: () => "__Host-prm_csrf=made-up-token",
    });
  });
  if (historyLength !== undefined)
    await page.addInitScript((length: number) => {
      Object.defineProperty(window.history, "length", {
        configurable: true,
        get: () => length,
      });
    }, historyLength);
  await open(page, list, { "chetana.language": "en" });
  await expect(page.getByText(list.ready).first()).toBeVisible({
    timeout: 30_000,
  });

  // The save, and the two reads after it: the recorded list with the new request on top, and the
  // new request itself.
  const answers = loadFixture(list.fixture);
  let sent = 0;
  await page.route(
    (url) =>
      url.pathname.endsWith("/expense-requests") ||
      url.pathname.endsWith(`/expense-requests/${NEW_REQUEST.request_number}`),
    async (route) => {
      const { pathname } = new URL(route.request().url());
      let data: unknown;
      if (route.request().method() === "POST") {
        sent += 1;
        data = { id: NEW_REQUEST.id };
      } else if (!pathname.endsWith("/expense-requests"))
        data = {
          ...NEW_REQUEST,
          steps: [
            {
              step: "SUBMITTED",
              note: null,
              at: NEW_REQUEST.created_at,
              by_name: NEW_REQUEST.requested_by_name,
            },
          ],
          advance: null,
          expenses: [],
          paybacks: [],
        };
      else if (sent === 0) {
        await route.fallback();
        return;
      } else {
        const recorded = JSON.parse(
          answers.get(`GET ${pathname}`)?.response.content.text ??
            '{"data":[]}',
        ) as { data: unknown[] };
        data = [NEW_REQUEST, ...recorded.data];
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data }),
      });
    },
  );

  await page
    .getByRole("button", { name: "New Expense request", exact: true })
    .click({ timeout: 30_000 });
  const form = page.getByRole("dialog", { name: "New Expense request" });
  await expect(form).toBeVisible();
  await form.getByLabel("Reason").fill(NEW_REQUEST.reason);
  await form.getByLabel("Amount").fill("12.00");
  await form.getByRole("button", { name: "Send", exact: true }).click();

  // The saved message shows on the request's page and on the list, so it proves the save only.
  await expect(
    page.getByText(`${NEW_REQUEST.request_number} submitted for approval.`),
    `${what}: no saved message, so the request was not saved`,
  ).toBeVisible();
  await expect(
    form,
    `${what}: the form is still open after its save went through`,
  ).toHaveCount(0);
  expect(sent, `${what}: the request was not sent once`).toBe(1);
  // The form takes its own history step away, and the page hears that a moment later.
  await page.waitForTimeout(600);

  const ownPage = page
    .getByRole("region", { name: NEW_REQUEST.request_number, exact: true })
    .filter({ hasText: NEW_REQUEST.reason });
  return {
    list,
    now: async () =>
      requestSeen(
        (await form.count()) > 0,
        await ownPage.isVisible(),
        await page.evaluate(() => window.location.hash),
      ),
  };
}

test("phone new request, its own page opens, en at 390×844", async ({
  page,
}) => {
  const what = "phone new request";
  const { list, now } = await saveNewRequest(page, what);
  await expect
    .poll(now, {
      message: `${what}: the new request was saved, but its own page is not the one shown`,
    })
    .toBe(
      requestSeen(false, true, `${list.hash}/${NEW_REQUEST.request_number}`),
    );

  // One Back, until the page has heard it and has drawn itself again.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        window.addEventListener(
          "popstate",
          () => {
            window.setTimeout(resolve, 300);
          },
          { once: true },
        );
        window.history.back();
      }),
  );
  await expect
    .poll(now, {
      message: `${what}: one Back after the save does not go to the list with the form closed`,
    })
    .toBe(requestSeen(false, false, list.hash));
  await expect(
    page.getByText(list.ready).first(),
    `${what}: one Back after the save does not show the list`,
  ).toBeVisible();
});

// 17b. A test of check 17 itself. The form tells a new address from a Back by the length of the
//      browser history, which a new address makes longer (`isNew` in src/shell/ui.tsx). Here the
//      length is always 1, so the form takes the request's page for a Back, as if that condition
//      were not there. The same save must then end on the list, not on the request's page.
test("phone new request, a lost page is caught, en at 390×844", async ({
  page,
}) => {
  const what = "phone new request, a lost page";
  const { list, now } = await saveNewRequest(page, what, 1);
  expect(
    await page.evaluate(() => window.history.length),
    `${what}: the length of the history is not held at 1, so this test proves nothing`,
  ).toBe(1);
  expect(
    await now(),
    `${what}: check 17 cannot fail: the page of the new request is not lost when the form takes it for a Back`,
  ).toBe(requestSeen(false, false, list.hash));
});

// 23. A form that opens from another form on a phone (T74). On a signed Lease, Terminate with the
//     ground "Rent unpaid after the day-30 notice" has the button "Record termination notice". It
//     closes Terminate and opens the form "Termination notice" in the same moment, and each form is
//     one step of the browser history. The step that Terminate takes away is not a press of Back, so
//     the new form must stay open. Its Close shows Terminate again, which must stay open too; then
//     one Back closes it, and the address is still the Lease. The warnings and the notices of the
//     Lease are not recorded: both answers are an empty list. Nothing is saved.
test("phone form to form, Termination notice, en at 390×844", async ({
  page,
}) => {
  const what = "phone form to form";
  const lease = SCREENS.find((item) => item.name === "lease-details");
  if (lease === undefined) throw new Error("no screen lease-details");
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, lease, { "chetana.language": "en" });
  await page.route(
    (url) =>
      /\/leases\/[^/]+\/(violation-warnings|termination-notices)$/.test(
        url.pathname,
      ),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { items: [] } }),
      });
    },
  );
  await expect(page.getByText(lease.ready).first()).toBeVisible({
    timeout: 30_000,
  });

  const terminate = page.getByRole("dialog", { name: "Terminate the Lease" });
  const notice = page.getByRole("dialog", { name: "Termination notice" });
  /** The form on the screen, once the history and the page are still. */
  const formNow = async () => {
    await page.waitForTimeout(600);
    if ((await notice.count()) > 0) return "Termination notice";
    return (await terminate.count()) > 0 ? "Terminate the Lease" : "no form";
  };

  await page.getByRole("button", { name: "Terminate", exact: true }).click();
  expect(
    await formNow(),
    `${what}: the Terminate form is not on the screen after "Terminate"`,
  ).toBe("Terminate the Lease");
  await terminate
    .getByRole("radio", { name: "Rent unpaid after the day-30 notice" })
    .check();
  await terminate
    .getByRole("button", { name: "Record termination notice", exact: true })
    .click();
  expect(
    await formNow(),
    `${what}: the Termination notice form is not on the screen after "Record termination notice"`,
  ).toBe("Termination notice");

  await notice.getByRole("button", { name: "Close", exact: true }).click();
  expect(
    await formNow(),
    `${what}: the Terminate form is not on the screen after Close of the Termination notice form`,
  ).toBe("Terminate the Lease");

  // One Back, until the page has heard it.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        window.addEventListener(
          "popstate",
          () => {
            resolve();
          },
          { once: true },
        );
        window.history.back();
      }),
  );
  expect(
    await formNow(),
    `${what}: one Back does not close the Terminate form`,
  ).toBe("no form");
  expect(
    await page.evaluate(() => window.location.hash),
    `${what}: the address changed when Back closed the Terminate form`,
  ).toBe(lease.hash);
});

// 24. The warning of Receive payment is in view when the confirm step closes (T103, UX-42, UX-45).
//     The recorded Customer pays $100.00, the answer is lost (503), and the person presses Cancel.
//     The warning that a payment may be saved is at the top of the form, and the button that was
//     pressed is at its end. On a phone the step is also one step of the browser history, and the
//     page may move when that step goes. Once the page is still, the whole warning is inside the
//     window and under the top bar, and nothing covers it; 1 px is allowed.
for (const [width, height] of [
  [390, 844],
  [1440, 900],
] as const) {
  const title = `warning in view, Receive payment, en at ${String(width)}×${String(height)}`;
  test(title, async ({ page }) => {
    const screen = SCREENS.find((item) => item.name === "receive-payment");
    if (screen === undefined) throw new Error("no screen receive-payment");
    await page.setViewportSize({ width, height });
    // The app sends no save without a sign-in token; this one is made up.
    await page.addInitScript(() => {
      Object.defineProperty(document, "cookie", {
        configurable: true,
        get: () => "__Host-prm_csrf=made-up-token",
      });
    });
    await open(page, screen, { "chetana.language": "en" });
    let sent = 0;
    await page.route(
      (url) => url.pathname.endsWith("/payments/receive"),
      async (route) => {
        sent += 1;
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: "{}",
        });
      },
    );
    const form = page.locator("form").filter({ has: page.locator("#rp-amt") });
    // The first tick box: the list of what the Customer owes is there.
    await expect(form.locator("#rp-pf-first")).toBeVisible({ timeout: 30_000 });
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(600);

    await form.locator("#rp-amt").fill("100.00");
    const button = form.getByRole("button", { name: "Receive payment" });
    await button.evaluate((el) => {
      el.scrollIntoView({ block: "center", behavior: "instant" });
    });
    if (width === 390)
      expect(
        await form.evaluate((el) => el.getBoundingClientRect().top),
        `${title}: the check proves nothing here: the top of the form is in view before the press`,
      ).toBeLessThan(0);
    await button.click();
    const step = page.getByRole("dialog", { name: "Receive this payment?" });
    await expect(step).toBeVisible();
    await step.getByRole("button", { name: "Receive payment" }).click();
    await expect(
      step.getByRole("alert"),
      `${title}: the confirm step does not say that the result is not known`,
    ).toContainText("it is not known whether the payment was saved");
    expect(sent, `${title}: the payment was not sent once`).toBe(1);
    await step.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(step).toHaveCount(0);

    const warning = page.locator(".ui-notice:visible").filter({
      hasText: "It is not known if a payment was saved: $100.00 from",
    });
    await expect(
      warning,
      `${title}: the form does not show the warning after Cancel`,
    ).toHaveCount(1);
    // On a phone the closed step takes its history step away a moment later.
    await page.waitForTimeout(600);
    await page.screenshot({
      path: join(
        SHOTS,
        `warning-in-view-${String(width)}x${String(height)}.png`,
      ),
    });
    const problems = await warning.evaluate((el) => {
      const px = (value: number) => String(Math.round(value));
      const rect = el.getBoundingClientRect();
      const top =
        document.querySelector(".shell-topbar")?.getBoundingClientRect()
          .bottom ?? 0;
      const found: string[] = [];
      if (rect.top < top - 1)
        found.push(
          `the warning starts ${px(top - rect.top)} px over the bottom edge of the top bar`,
        );
      if (rect.bottom > window.innerHeight + 1)
        found.push(
          `the warning ends ${px(rect.bottom - window.innerHeight)} px under the bottom edge of the window`,
        );
      if (found.length > 0) return found;
      const x = (rect.left + rect.right) / 2;
      const covered = [
        rect.top + 4,
        (rect.top + rect.bottom) / 2,
        rect.bottom - 4,
      ].some((y) => !el.contains(document.elementFromPoint(x, y)));
      return covered ? ["something covers the warning"] : [];
    });
    expect(
      problems,
      `${title}: after Cancel the warning is not in view: ${problems.join("; ")}`,
    ).toEqual([]);
  });
}

// 30. The focus stays in the shared window (T137, UX-42), at 1440×900 and by keyboard only. Two
//     windows: the confirm step of Receive payment, where every control goes off while the press
//     runs, and the Start window of a Joint Inspection, where the search box before the pressed
//     button stays on. The answer is held: the focus is in the window, Tab and Shift+Tab, three
//     times each, stay inside, and Enter and Space send nothing. Then the server answers 503: the
//     focus is still in the window, and one Shift+Tab stays inside; in Receive payment it reaches
//     the button "Receive payment". One request was sent in all. The Inspections page is not
//     recorded, so its lists, one Lease and the right to record an inspection are made up.
interface FocusPlace {
  /** On the window, or on something in it that is not off. */
  inside: boolean;
  name: string;
}

/** Runs in the page: what has the focus. */
function focusPlace(): FocusPlace {
  const el = document.activeElement;
  if (el === null || el === document.body)
    return { inside: false, name: "nothing" };
  if (el.getAttribute("role") === "dialog")
    return { inside: true, name: "the window" };
  const words =
    el.getAttribute("aria-label") ??
    (el instanceof HTMLInputElement
      ? el.labels?.[0]?.textContent
      : el.textContent) ??
    "";
  return {
    inside: el.closest('[role="dialog"]') !== null && !el.matches(":disabled"),
    name: `"${words.trim().replace(/\s+/g, " ").slice(0, 40)}" (${el.tagName.toLowerCase()})`,
  };
}

/** Walks through the open window while its answer is held, and once more after `answer`. */
async function focusProblems(
  page: Page,
  shot: string,
  sent: () => number,
  answer: () => Promise<void>,
  /** What one Shift+Tab reaches after the answer, where only one place is right. */
  reaches?: string,
): Promise<string[]> {
  const problems: string[] = [];
  const look = async (when: string): Promise<FocusPlace> => {
    const place = await page.evaluate(focusPlace);
    if (!place.inside)
      problems.push(
        `${when}: the focus is outside the window, on ${place.name}`,
      );
    return place;
  };
  // The browser takes the focus from a control that is off a moment later.
  await page.waitForTimeout(300);
  await look("the press runs");
  await page.screenshot({ path: join(SHOTS, `${shot}.png`) });
  for (const key of ["Tab", "Shift+Tab"])
    for (const time of [1, 2, 3]) {
      await page.keyboard.press(key);
      await look(`the press runs, ${key} ${String(time)}`);
    }
  for (const key of ["Enter", "Space"]) {
    // Outside the window the key would press something on the page behind.
    if ((await page.evaluate(focusPlace)).inside)
      await page.keyboard.press(key);
    else problems.push(`the press runs: ${key} was not tried in the window`);
  }
  await answer();
  await page.waitForTimeout(300);
  await look("after a 503");
  await page.keyboard.press("Shift+Tab");
  const place = await look("after a 503, Shift+Tab");
  if (reaches !== undefined && place.inside && place.name !== reaches)
    problems.push(
      `after a 503, Shift+Tab: the focus is on ${place.name}, not on ${reaches}`,
    );
  if (sent() !== 1)
    problems.push(`${String(sent())} requests were sent, not 1`);
  return problems;
}

/** Holds the answer to a save, then gives a 503. */
function heldAnswer() {
  let sent = 0;
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    sent: () => sent,
    release: () => {
      release();
    },
    fulfill: async (route: Route) => {
      sent += 1;
      await released;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: "{}",
      });
    },
  };
}

test("focus stays in the window, Receive payment, en at 1440×900", async ({
  page,
}) => {
  const what = "focus stays in the window, Receive payment";
  const screen = SCREENS.find((item) => item.name === "receive-payment");
  if (screen === undefined) throw new Error("no screen receive-payment");
  await page.setViewportSize({ width: 1440, height: 900 });
  // The app sends no save without a sign-in token; this one is made up.
  await page.addInitScript(() => {
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: () => "__Host-prm_csrf=made-up-token",
    });
  });
  await open(page, screen, { "chetana.language": "en" });
  const held = heldAnswer();
  await page.route(
    (url) => url.pathname.endsWith("/payments/receive"),
    held.fulfill,
  );
  const form = page.locator("form").filter({ has: page.locator("#rp-amt") });
  // The first tick box: the list of what the Customer owes is there.
  await expect(form.locator("#rp-pf-first")).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(600);
  await form.locator("#rp-amt").fill("100.00");
  await form.getByRole("button", { name: "Receive payment" }).press("Enter");

  const step = page.getByRole("dialog", { name: "Receive this payment?" });
  await expect(
    step.getByRole("button", { name: "Cancel", exact: true }),
    `${what}: the confirm step does not open with the focus on Cancel`,
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    step.getByRole("button", { name: "Receive payment" }),
    `${what}: Tab does not go from Cancel to the main button`,
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect
    .poll(held.sent, { message: `${what}: the payment was not sent` })
    .toBe(1);

  const problems = await focusProblems(
    page,
    "focus-in-window-receive-payment",
    held.sent,
    async () => {
      held.release();
      await expect(
        step.getByRole("alert"),
        `${what}: the confirm step does not say that the result is not known`,
      ).toContainText("it is not known whether the payment was saved");
    },
    '"Receive payment" (button)',
  );
  expect(problems, `${what}:\n${problems.join("\n")}`).toEqual([]);
});

test("focus stays in the window, Start an inspection, en at 1440×900", async ({
  page,
}) => {
  const what = "focus stays in the window, Start an inspection";
  const recorded = SCREENS.find((item) => item.name === "receive-payment");
  if (recorded === undefined) throw new Error("no screen receive-payment");
  const access = loadFixture(recorded.fixture).get(
    "GET /api/v1/identity/me/access",
  )?.response.content.text;
  if (access === undefined) throw new Error("no recorded rights");
  const rights = JSON.parse(access) as {
    data: { capabilities: { capability: string; property_ids: string[] }[] };
  };
  rights.data.capabilities.push({
    capability: "joint_inspections.record",
    property_ids: rights.data.capabilities[0]?.property_ids ?? [],
  });
  const lists = {
    as_of: "2026-11-12",
    move_outs: [],
    unit_checks: [],
    leases: [
      {
        lease_id: "00000000-0000-4000-8000-000000000301",
        lease_number: "U101L0001",
        status: "SIGNED",
        unit_id: "00000000-0000-4000-8000-000000000302",
        unit_number: "U101",
        tenant_name: "Made-up Tenant",
        start_date: "2026-11-12",
        move_out_date: "2027-11-11",
        renewal: false,
        renewed: false,
        move_in: null,
        move_out: null,
      },
    ],
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  // The app sends no save without a sign-in token; this one is made up.
  await page.addInitScript(() => {
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: () => "__Host-prm_csrf=made-up-token",
    });
  });
  await open(
    page,
    { ...recorded, hash: "#/inspections" },
    { "chetana.language": "en" },
  );
  const held = heldAnswer();
  await page.route(
    (url) =>
      url.pathname === "/api/v1/identity/me/access" ||
      /\/properties\/[^/]+\/(joint-)?inspections$/.test(url.pathname),
    async (route) => {
      if (route.request().method() === "POST") {
        await held.fulfill(route);
        return;
      }
      const { pathname } = new URL(route.request().url());
      let body: unknown = { data: lists };
      if (pathname.endsWith("/access")) body = rights;
      else if (pathname.endsWith("/joint-inspections")) body = { data: [] };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    },
  );
  await page.reload();
  const start = page.getByRole("button", {
    name: "Start inspection",
    exact: true,
  });
  await expect(start).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await start.press("Enter");

  const dialog = page.getByRole("dialog", { name: "Start an inspection" });
  await expect(
    dialog.getByLabel("Unit or tenant"),
    `${what}: the window does not open with the focus in its search box`,
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Move-in U101", exact: true }),
    `${what}: Tab does not go from the search box to the first button`,
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect
    .poll(held.sent, { message: `${what}: the Start was not sent` })
    .toBe(1);

  const problems = await focusProblems(
    page,
    "focus-in-window-start-inspection",
    held.sent,
    async () => {
      held.release();
      await expect(
        dialog.getByRole("alert"),
        `${what}: the window does not say that the result is not known`,
      ).toContainText("it is not known if the inspection was started");
    },
  );
  expect(problems, `${what}:\n${problems.join("\n")}`).toEqual([]);
});

// 25. The list of buildings could not be loaded (T110, UX-45, DL-250). The recorded data has no
//     buildings and no Unit setup lists, so the check adds made-up ones: two buildings, one floor
//     and one Unit Type. Building Two is chosen in the menu, then the app is opened again and every
//     read of the buildings fails (500). The open menu shows the notice with Retry. New Unit shows
//     the Building box on Building Two, and a notice with Retry inside the window. The page is not
//     wider than the window. One picture of the menu and one of New Unit, at each size.
const MADE_UP_BUILDINGS = ["Building One", "Building Two"].map(
  (name, index) => ({
    building_id: `00000000-0000-4000-8000-00000000025${String(index + 1)}`,
    property_id: "00000000-0000-4000-8000-000000000250",
    name_en: name,
    name_km: null,
    address_text: null,
    description: null,
    takes_short_stays: false,
    sort_order: index,
    removed: false,
    unit_count: 0,
    version: 1,
  }),
);
const madeUpSetupItem = (kind: string, code: string, name: string) => ({
  item_id: `made-up-${code}`,
  list_kind: kind,
  code,
  name_en: name,
  name_km: null,
  sort_order: 0,
  removed: false,
  in_use: false,
  version: 1,
  feature_type_item_id: null,
});
const MADE_UP_UNIT_SETUP = {
  lists: {
    FLOOR: [madeUpSetupItem("FLOOR", "F001", "Floor 1")],
    UNIT_TYPE: [madeUpSetupItem("UNIT_TYPE", "STUDIO", "Studio")],
    VIEW: [],
    KITCHEN: [],
    ROOM_FEATURE: [],
    FEATURE_TYPE: [],
    UNIT_FEATURE: [],
    ITEM_TYPE: [],
    PARKING_TYPE: [],
  },
  can_manage: true,
};

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  const size = `${String(width)}×${String(height)}`;
  const title = `buildings could not be loaded, Units, en at ${size}`;
  test(title, async ({ page }) => {
    const units = SCREENS.find((item) => item.name === "units");
    if (units === undefined) throw new Error("no screen units");
    await page.setViewportSize({ width, height });
    await open(page, units, { "chetana.language": "en" });
    let fails = false;
    await page.route(
      (url) =>
        /^\/properties\/[^/]+\/(buildings|unit-setup)$/.test(url.pathname),
      async (route) => {
        const buildings = new URL(route.request().url()).pathname.endsWith(
          "/buildings",
        );
        await route.fulfill({
          status: buildings && fails ? 500 : 200,
          contentType: "application/json",
          body: JSON.stringify(
            buildings && fails
              ? {}
              : {
                  data: buildings
                    ? { items: MADE_UP_BUILDINGS, can_manage: true }
                    : MADE_UP_UNIT_SETUP,
                },
          ),
        });
      },
    );
    const newUnit = page.getByRole("button", { name: "New Unit", exact: true });
    const menu = page.locator("#shell-nav");
    const menuButton = page.getByRole("button", { name: "Menu", exact: true });
    /** Opens the app again; on a phone the menu is opened too. */
    const openAgain = async () => {
      await page.reload();
      await expect(newUnit).toBeVisible({ timeout: 30_000 });
      if (await menuButton.isVisible()) await menuButton.click();
      await expect(
        menu.getByLabel("Building", { exact: true }),
        `${title}: the check proves nothing here: the menu has no Building switch`,
      ).toBeVisible();
    };
    const shot = async (state: string) => {
      await page.waitForTimeout(600);
      await page.screenshot({
        path: join(
          SHOTS,
          `buildings-failed-${String(width)}x${String(height)}-${state}.png`,
        ),
      });
    };

    await openAgain();
    await menu
      .getByLabel("Building", { exact: true })
      .selectOption({ label: "Building Two" });
    fails = true;
    await openAgain();
    const menuNotice = menu.locator(".ui-notice:visible").filter({
      hasText: "The list of buildings could not be loaded. Press Retry.",
    });
    await expect(
      menuNotice.getByRole("button", { name: "Retry", exact: true }),
      `${title}: the open menu shows no notice with Retry`,
    ).toBeVisible();
    await shot("menu");
    const closeMenu = page.getByRole("button", {
      name: "Close the menu",
      exact: true,
    });
    if (await closeMenu.isVisible()) await closeMenu.click();

    await newUnit.click();
    const dialog = page.getByRole("dialog", { name: "New Unit" });
    await expect(dialog).toBeVisible();
    await shot("new-unit");
    const problems: string[] = [];
    const box = dialog
      .getByLabel(/^Building/)
      .and(page.locator("select:visible"));
    if ((await box.count()) !== 1)
      problems.push(
        "New Unit shows no Building box after the list of buildings failed",
      );
    else {
      const shown = await box.evaluate(
        (el: HTMLSelectElement) => el.selectedOptions[0]?.textContent ?? "",
      );
      if (shown !== "Building Two")
        problems.push(
          `the Building box shows "${shown}", and Building Two is chosen in the menu`,
        );
    }
    const notice = dialog.locator(".ui-notice:visible").filter({
      hasText:
        "The list of buildings could not be loaded, so this list may be old. Press Retry.",
    });
    const retry = notice.getByRole("button", { name: "Retry", exact: true });
    if ((await retry.count()) !== 1)
      problems.push(
        "New Unit shows no notice with Retry after the list of buildings failed",
      );
    const wide = await page.evaluate(() =>
      Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    );
    if (wide > width + 1)
      problems.push(
        `the page is ${String(wide)} px wide in a ${String(width)} px window`,
      );
    expect(problems, `${title}:\n${problems.join("\n")}`).toEqual([]);
  });
}

// 28. The new rows and signs on Settings, Unit setup (T131, UX-60, UX-71, UX-73): the tables of
//     Buildings and of Unit features, with the made-up buildings of check 25 and two made-up
//     features; one building and one feature have a Khmer name, and the feature in use has no
//     Remove. Each step in a row is a sign alone of 22 px, with no border and no fill, in the text
//     colour, or red for Remove, in a press area of 44 × 44 px; the steps of a row are on one line.
//     A row is at least 48 px high, its cells have 12 px above and below and 16 px at the sides, and
//     the signs do not make it higher. The column names are 14 px at medium weight and stand at the
//     top. Tab goes from the button Add to each sign in turn, and each shows the focus ring. The card
//     and the page are not wider than the window. 0.5 px is allowed for a size. One picture of
//     Buildings and one of Unit features at each size and look, taken before anything is measured;
//     a table that is wider than its box is first slid to its signs.
const SIGN_BUILDINGS = MADE_UP_BUILDINGS.map((building, index) => ({
  ...building,
  name_km: index === 0 ? null : "អគារ ២",
}));
const SIGN_UNIT_SETUP = {
  ...MADE_UP_UNIT_SETUP,
  lists: {
    ...MADE_UP_UNIT_SETUP.lists,
    UNIT_FEATURE: [
      {
        ...madeUpSetupItem("UNIT_FEATURE", "BEDROOM", "Bedroom"),
        name_km: "បន្ទប់គេង",
        in_use: true,
      },
      madeUpSetupItem("UNIT_FEATURE", "TERRACE", "Terrace"),
    ],
  },
};
const SIGN_LISTS = [
  {
    list: "Buildings",
    steps: [
      "Edit: Building One",
      "Remove: Building One",
      "Edit: Building Two",
      "Remove: Building Two",
    ],
  },
  {
    list: "Unit features",
    steps: ["Edit: Bedroom", "Edit: Terrace", "Remove: Terrace"],
  },
] as const;

/** Runs in the page: what is wrong with the rows, the signs and the column names of one card. */
function rowsAndSigns(card: Element): string[] {
  const problems: string[] = [];
  const px = (value: number) => String(Math.round(value * 10) / 10);
  const is = (value: number, wanted: number) => Math.abs(value - wanted) <= 0.5;
  const clear = (colour: string) =>
    colour === "transparent" || /^rgba\(.*, 0\)$/.test(colour);
  /** The colour a CSS setting has here, in the look that is on. */
  const setting = (name: string) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${name})`;
    card.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  };

  // The last column has only a name for a screen reader.
  const names = [...card.querySelectorAll("thead th")].filter(
    (th) => th.querySelector(".ui-sr") === null,
  );
  if (names.length === 0) problems.push("the table has no column names");
  const tops: number[] = [];
  for (const th of names) {
    const name = `the column name "${th.textContent}"`;
    const style = getComputedStyle(th);
    if (style.verticalAlign !== "top")
      problems.push(
        `${name} stands at the ${style.verticalAlign} of its row, not at the top (UX-73)`,
      );
    if (style.fontSize !== "14px" || style.fontWeight !== "500")
      problems.push(
        `${name} is ${style.fontSize} at weight ${style.fontWeight}, not 14px at 500 (UX-73)`,
      );
    const range = document.createRange();
    range.selectNodeContents(th);
    const line = range.getClientRects()[0];
    if (line !== undefined) tops.push(line.top);
  }
  if (Math.max(...tops) - Math.min(...tops) > 1)
    problems.push("the column names do not start on one line (UX-73)");

  for (const row of card.querySelectorAll("tbody tr")) {
    const steps = [...row.querySelectorAll("button")];
    const label = (step: Element) =>
      step.getAttribute("aria-label") ?? step.textContent;
    const first = steps[0];
    const name = `the row "${first === undefined ? row.textContent : label(first).replace(/^[^:]*: /, "")}"`;

    const height = row.getBoundingClientRect().height;
    for (const step of steps) step.style.display = "none";
    const bare = row.getBoundingClientRect().height;
    for (const step of steps) step.style.display = "";
    if (height < 47.5)
      problems.push(`${name} is ${px(height)} px high, under 48 (UX-71)`);
    // 1 px more is the line under the row.
    if (height > Math.max(bare, 48) + 1.5)
      problems.push(
        `the steps make ${name} ${px(height)} px high; without them it is ${px(bare)} px (UX-71)`,
      );
    for (const cell of row.querySelectorAll("td")) {
      const style = getComputedStyle(cell);
      const [top, right, bottom, left] = [
        style.paddingTop,
        style.paddingRight,
        style.paddingBottom,
        style.paddingLeft,
      ].map(parseFloat) as [number, number, number, number];
      const signs = cell.querySelector("button") !== null;
      const space = `${px(top)} px above, ${px(bottom)} px below and ${px(left)} and ${px(right)} px at the sides`;
      if (
        !is(left, 16) ||
        !is(right, 16) ||
        (!signs && (!is(top, 12) || !is(bottom, 12)))
      )
        problems.push(
          `${name}: ${signs ? "the cell with the steps" : `the cell "${cell.textContent}"`} has ${space}, not ${signs ? "16 at the sides" : "12, 12 and 16"} (UX-71)`,
        );
    }

    const places = steps.map((step) => step.getBoundingClientRect().top);
    if (places.length > 1 && Math.max(...places) - Math.min(...places) > 1)
      problems.push(`${name}: its steps are not on one line (UX-60)`);
    for (const step of steps) {
      const named = `the step "${label(step)}"`;
      const box = step.getBoundingClientRect();
      if (!is(box.width, 44) || !is(box.height, 44))
        problems.push(
          `${named} is ${px(box.width)} × ${px(box.height)} px to press, not 44 × 44 (UX-60)`,
        );
      const words = step.innerText.trim();
      if (words !== "") {
        problems.push(
          `${named} shows the words "${words}", not a sign alone (UX-60)`,
        );
        continue;
      }
      const sign = step.querySelector("svg")?.getBoundingClientRect();
      if (sign === undefined) problems.push(`${named} shows no sign (UX-60)`);
      else if (!is(sign.width, 22) || !is(sign.height, 22))
        problems.push(
          `${named} has a sign of ${px(sign.width)} × ${px(sign.height)} px, not 22 (UX-60)`,
        );
      const style = getComputedStyle(step);
      if (parseFloat(style.borderTopWidth) > 0 && !clear(style.borderTopColor))
        problems.push(`${named} has a border (UX-60)`);
      if (!clear(style.backgroundColor) || style.backgroundImage !== "none")
        problems.push(`${named} has a fill (UX-60)`);
      const colour = label(step).startsWith("Remove") ? "--err" : "--text";
      if (style.color !== setting(colour))
        problems.push(
          `${named} is ${style.color}, not ${setting(colour)} (${colour})`,
        );
    }
  }

  const rect = card.getBoundingClientRect();
  if (rect.left < -1 || rect.right > window.innerWidth + 1)
    problems.push(
      `the card goes from ${px(rect.left)} to ${px(rect.right)} px in a ${px(window.innerWidth)} px window`,
    );
  const wide = Math.max(
    document.documentElement.scrollWidth,
    document.body.scrollWidth,
  );
  if (wide > window.innerWidth + 1)
    problems.push(
      `the page is ${px(wide)} px wide in a ${px(window.innerWidth)} px window`,
    );
  return problems;
}

for (const [width, height, looks] of [
  [320, 568, ["light"]],
  [360, 740, ["light"]],
  [390, 844, ["light", "dark"]],
  [768, 1024, ["light"]],
  [1024, 768, ["light"]],
  [1440, 900, ["light", "dark"]],
] as const)
  for (const look of looks) {
    const title = `new rows and signs, Unit setup, en ${look} at ${String(width)}×${String(height)}`;
    test(title, async ({ page }) => {
      const settings = SCREENS.find(
        (item) => item.name === "settings-business",
      );
      if (settings === undefined) throw new Error("no screen settings");
      await page.emulateMedia({ colorScheme: look });
      await page.setViewportSize({ width, height });
      await open(
        page,
        { ...settings, hash: "#/settings/units" },
        { "chetana.language": "en" },
      );
      await page.route(
        (url) =>
          /^\/properties\/[^/]+\/(buildings|unit-setup)$/.test(url.pathname),
        async (route) => {
          const buildings = new URL(route.request().url()).pathname.endsWith(
            "/buildings",
          );
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              data: buildings
                ? { items: SIGN_BUILDINGS, can_manage: true }
                : SIGN_UNIT_SETUP,
            }),
          });
        },
      );
      await page.reload();
      const lists = page.getByRole("group", { name: "Unit setup lists" });
      await expect(
        lists,
        `${title}: Unit setup did not open on the recorded data`,
      ).toBeVisible({ timeout: 30_000 });

      const problems: string[] = [];
      for (const { list, steps } of SIGN_LISTS) {
        await lists.getByRole("button", { name: list, exact: true }).click();
        const card = page.getByRole("region", { name: list, exact: true });
        await expect(
          card.locator("tbody tr"),
          `${title}: ${list} does not show its two made-up rows`,
        ).toHaveCount(2);
        await card.evaluate((el) => {
          el.scrollIntoView({ block: "center", behavior: "instant" });
          const box = el.querySelector(".ui-tablewrap");
          if (box !== null) box.scrollLeft = box.scrollWidth;
        });
        await page.waitForTimeout(600);
        await page.screenshot({
          path: join(
            SHOTS,
            `unit-setup-signs-${look}-${String(width)}x${String(height)}-${list.toLowerCase().replaceAll(" ", "-")}.png`,
          ),
        });

        const found = await card.evaluate(rowsAndSigns);
        problems.push(...found.map((problem) => `${list}: ${problem}`));

        // From the button Add, Tab reaches every step in turn, and each shows the ring.
        await card.getByRole("button", { name: /^Add: / }).focus();
        for (const step of steps) {
          await page.keyboard.press("Tab");
          const at = await page.evaluate(() => {
            const el = document.activeElement;
            if (el === null) return { name: "nothing", ring: false };
            const style = getComputedStyle(el);
            return {
              name: el.getAttribute("aria-label") ?? el.tagName.toLowerCase(),
              ring:
                el.matches(":focus-visible") &&
                style.outlineStyle !== "none" &&
                parseFloat(style.outlineWidth) >= 2 &&
                !/^rgba\(.*, 0\)$/.test(style.outlineColor),
            };
          });
          if (at.name !== step) {
            problems.push(
              `${list}: Tab reaches "${at.name}", not the step "${step}" (UX-42)`,
            );
            break;
          }
          if (!at.ring)
            problems.push(
              `${list}: the step "${step}" shows no focus ring (UX-42)`,
            );
        }
      }
      expect(problems, `${title}:\n${problems.join("\n")}`).toEqual([]);
    });
  }

// 27. One Unit could not be loaded (T130, UX-45). The page of a made-up Unit is opened, and the read
//     of that Unit fails (500); every other read is the recorded one. The page says that the Unit
//     could not be loaded, and not that it was not found. Retry is inside the window and nothing
//     covers it, and the page is not wider than the window. One picture at each size.
const MADE_UP_UNIT = "00000000-0000-4000-8000-000000000270";
for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  const title = `a Unit could not be loaded, Units, en at ${String(width)}×${String(height)}`;
  test(title, async ({ page }) => {
    const units = SCREENS.find((item) => item.name === "units");
    if (units === undefined) throw new Error("no screen units");
    await page.setViewportSize({ width, height });
    await open(
      page,
      { ...units, hash: `#/units/${MADE_UP_UNIT}` },
      { "chetana.language": "en" },
    );
    let reads = 0;
    await page.route(
      (url) => url.pathname === `/units/${MADE_UP_UNIT}`,
      async (route) => {
        reads += 1;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: "{}",
        });
      },
    );
    await page.reload();
    const notice = page
      .locator(".ui-notice:visible")
      .filter({ hasText: /This Unit (was not found|could not be loaded)/ });
    await expect(
      notice,
      `${title}: the page says nothing about the failed read`,
    ).toHaveCount(1, { timeout: 30_000 });
    expect(
      reads,
      `${title}: the check proves nothing here: the Unit was not read`,
    ).toBeGreaterThan(0);
    await page.waitForTimeout(600);
    await page.screenshot({
      path: join(
        SHOTS,
        `unit-not-loaded-${String(width)}x${String(height)}.png`,
      ),
    });

    const problems: string[] = [];
    const words =
      "This Unit could not be loaded. Check the connection and press Retry.";
    const said = await notice.locator("p").innerText();
    if (said !== words)
      problems.push(
        `the read failed with 500, and the page says "${said}" and not "${words}"`,
      );
    const retry = notice.getByRole("button", { name: "Retry", exact: true });
    if ((await retry.count()) !== 1) problems.push("the notice has no Retry");
    else if (
      !(await retry.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return (
          rect.top >= 0 &&
          rect.left >= 0 &&
          rect.bottom <= window.innerHeight &&
          rect.right <= window.innerWidth &&
          el.contains(
            document.elementFromPoint(
              (rect.left + rect.right) / 2,
              (rect.top + rect.bottom) / 2,
            ),
          )
        );
      }))
    )
      problems.push("Retry is not in view, or something covers it");
    const wide = await page.evaluate(() =>
      Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    );
    if (wide > width + 1)
      problems.push(
        `the page is ${String(wide)} px wide in a ${String(width)} px window`,
      );
    expect(problems, `${title}:\n${problems.join("\n")}`).toEqual([]);
  });
}

// 29. New Unit got no clear answer (T130, UX-45). The person types U203, a number that the recorded
//     list has, chooses Not for rent and types a Rent. The save gets a 500, and so does the read of the
//     list after Cancel: the message over the list says that it is not known, with Retry. Then Retry
//     reads the Units, but not the Settings lists: the message has its longest words, the link to the
//     Unit and Retry. Each time the whole message is inside the window and under the top bar, nothing
//     covers it or its buttons, and the page is not wider than the window; 1 px is allowed. The Unit
//     setup lists are the made-up ones of check 25. Two pictures at each size.
for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  const title = `New Unit was not clear, Units, en at ${String(width)}×${String(height)}`;
  test(title, async ({ page }) => {
    const units = SCREENS.find((item) => item.name === "units");
    if (units === undefined) throw new Error("no screen units");
    await page.setViewportSize({ width, height });
    // The app sends no save without a sign-in token; this one is made up.
    await page.addInitScript(() => {
      Object.defineProperty(document, "cookie", {
        configurable: true,
        get: () => "__Host-prm_csrf=made-up-token",
      });
    });
    await open(page, units, { "chetana.language": "en" });
    let listFails = false;
    let setupFails = false;
    let sent = 0;
    const answer = (status: number, body: object) => ({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
    await page.route(
      (url) => /^\/properties\/[^/]+\/unit-setup$/.test(url.pathname),
      async (route) => {
        await route.fulfill(
          setupFails
            ? answer(500, {})
            : answer(200, { data: MADE_UP_UNIT_SETUP }),
        );
      },
    );
    await page.route(
      (url) => /^\/properties\/[^/]+\/units$/.test(url.pathname),
      async (route) => {
        const saves = route.request().method() === "POST";
        if (saves) sent += 1;
        if (saves || listFails) await route.fulfill(answer(500, {}));
        else await route.fallback();
      },
    );
    await page.reload();
    const newUnit = page.getByRole("button", { name: "New Unit", exact: true });
    await expect(newUnit).toBeVisible({ timeout: 30_000 });
    await newUnit.click();
    const dialog = page.getByRole("dialog", { name: "New Unit" });
    await dialog.getByLabel(/^Unit number/).fill("U203");
    await dialog.getByLabel(/^Floor/).selectOption({ label: "Floor 1" });
    await dialog.getByLabel("Not for rent", { exact: true }).check();
    await dialog.getByLabel("Default Rent per month").fill("350.00");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      dialog.getByRole("alert"),
      `${title}: the window does not say that the result is not known`,
    ).toContainText("it is not known if this was saved");
    expect(sent, `${title}: the Unit was not sent once`).toBe(1);
    listFails = true;
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    const message = page
      .locator(".ui-notice.warn:visible")
      .filter({ hasText: "It is not known if Unit U203 was saved." });
    await expect(
      message,
      `${title}: after Cancel the list does not say that it is not known if Unit U203 was saved`,
    ).toHaveCount(1);
    const retry = message.getByRole("button", { name: "Retry", exact: true });
    const link = message.getByRole("link", {
      name: "Open Unit U203",
      exact: true,
    });
    const problems: string[] = [];
    /** Takes a picture and measures the message, when the page is still. */
    const measure = async (state: string, words: string) => {
      // On a phone the closed window takes its history step away a moment later.
      await page.waitForTimeout(600);
      await page.screenshot({
        path: join(
          SHOTS,
          `new-unit-not-clear-${String(width)}x${String(height)}-${state}.png`,
        ),
      });
      const said = (await message.locator("p").allInnerTexts()).join(" ");
      if (said !== words)
        problems.push(
          `${state}: the message says "${said}" and not "${words}"`,
        );
      const found = await message.evaluate((el) => {
        const px = (value: number) => String(Math.round(value));
        const list: string[] = [];
        const top =
          document.querySelector(".shell-topbar")?.getBoundingClientRect()
            .bottom ?? 0;
        const rect = el.getBoundingClientRect();
        if (rect.top < top - 1)
          list.push(
            `the message starts ${px(top - rect.top)} px over the bottom edge of the top bar`,
          );
        if (rect.bottom > window.innerHeight + 1)
          list.push(
            `the message ends ${px(rect.bottom - window.innerHeight)} px under the bottom edge of the window`,
          );
        for (const part of [el, ...el.querySelectorAll("p, a, button")]) {
          const box = part.getBoundingClientRect();
          const name = part === el ? "the message" : `"${part.textContent}"`;
          if (box.left < -1 || box.right > window.innerWidth + 1)
            list.push(`${name} is wider than the window`);
          else if (
            !part.contains(
              document.elementFromPoint(
                (box.left + box.right) / 2,
                (box.top + box.bottom) / 2,
              ),
            )
          )
            list.push(`something covers ${name}, or it is not in view`);
        }
        const wide = Math.max(
          document.documentElement.scrollWidth,
          document.body.scrollWidth,
        );
        if (wide > window.innerWidth + 1)
          list.push(
            `the page is ${px(wide)} px wide in a ${px(window.innerWidth)} px window`,
          );
        return list;
      });
      problems.push(...found.map((problem) => `${state}: ${problem}`));
    };

    const start =
      "It is not known if Unit U203 was saved. Not sent: Not for rent, Rent and Services.";
    await expect(
      retry,
      `${title}: the read of the list failed, and the message has no Retry`,
    ).toBeVisible();
    await measure(
      "list-failed",
      `${start} The list of Units could not be loaded again, so it may be old. Press Retry.`,
    );

    listFails = false;
    setupFails = true;
    await retry.click();
    await expect(
      link,
      `${title}: Retry read the list with Unit U203, and the message has no link to it`,
    ).toBeVisible();
    await expect(
      retry,
      `${title}: the Settings lists failed, and the message has no Retry`,
    ).toBeVisible();
    await measure(
      "settings-failed",
      `${start} There is a Unit with this number now. You or someone else made it, so open it and check it. The Settings lists could not be loaded again, so some names on this page may be old.`,
    );
    expect(problems, `${title}:\n${problems.join("\n")}`).toEqual([]);
  });
}

// 18. The column headings of a table that scrolls (T29, UX-47). The table fit (src/shell/tableFit.ts)
//     picks one table of a page: it scrolls in its own box, or the page scrolls and the headings
//     stick under the top bar. The check stops at five places on the way down. At each place every
//     heading is at the top line, the heading itself is what is drawn there and not another cell,
//     and each row name is in its own row; 2 px is allowed. The tables with row names, and two
//     reports on a phone, must really scroll, or the check fails; the two Attendance tables get
//     three times the recorded staff for this. Every other recorded screen is measured where its
//     table scrolls. Then Budget, slid sideways to its last column: "Account", the account names
//     and the section names are at the left edge and nothing covers them.
interface HeadingTable {
  screen: string;
  width: number;
  height: number;
  languages: readonly string[];
  /** The rows have names of their own (a row heading), so taking them away cannot pass. */
  names?: true;
  /** Utilities: the "All" filter is pressed first, for the readings of several months. */
  allMonths?: true;
  /** Attendance: the answer (by the end of its address) that gets more staff. The seven recorded
   *  people fit the screen, or nearly, so their table does not scroll far enough. */
  moreStaff?: string;
}
const HEADING_TABLES: readonly HeadingTable[] = [
  ...["ledger-budget", "ledger-chart"].map(
    (screen) =>
      ({
        screen,
        width: 1440,
        height: 900,
        languages: ["en", "km"],
        names: true,
      }) as const,
  ),
  {
    screen: "hr-attendance-week",
    width: 1440,
    height: 900,
    languages: ["en", "km"],
    names: true,
    moreStaff: "/hr/attendance/week",
  },
  {
    screen: "hr-attendance-month",
    width: 1440,
    height: 720,
    languages: ["en"],
    names: true,
    moreStaff: "/hr/attendance/month",
  },
  {
    screen: "utilities",
    width: 1440,
    height: 900,
    languages: ["en"],
    names: true,
    allMonths: true,
  },
  ...["ledger-balance-sheet", "ledger-cash-flow"].map(
    (screen) =>
      ({
        screen,
        width: 390,
        height: 844,
        languages: ["en", "km"],
      }) as const,
  ),
];
const HEADING_STEPS = 5;

interface HeadingsFound {
  /** Why the table proves nothing (it does not scroll far enough); "" when it does. */
  still: string;
  /** How many row names the table has. */
  names: number;
  problems: string[];
}

/** Runs in the page. Scrolls the table the table fit chose, or the page, in `steps` steps. */
async function tableHeadings(steps: number): Promise<HeadingsFound> {
  const box = document.querySelector<HTMLElement>(
    ".ui-tablewrap.ui-tscroll, .ui-tablewrap.ui-tflow",
  );
  const table = box?.querySelector<HTMLTableElement>("table.ui-table") ?? null;
  const headRow = table?.tHead?.rows[0];
  if (box === null || table === null || headRow === undefined)
    return {
      still: "no table whose headings stay while it scrolls",
      names: 0,
      problems: [],
    };
  const px = (value: number) => String(Math.round(Math.abs(value)));
  const words = (el: Element): string => {
    const text = el.textContent.trim().replace(/\s+/g, " ");
    return text === ""
      ? `<${el.tagName.toLowerCase()}>`
      : `"${text.length > 32 ? `${text.slice(0, 32)}…` : text}"`;
  };
  const drawn = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    return (
      rect.width > 1 &&
      rect.height > 1 &&
      getComputedStyle(el).visibility !== "hidden"
    );
  };
  const frames = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          resolve();
        });
      });
    });

  // On a phone a list drawn as cards hides its headings in a box of 1 × 1 px.
  const head = headRow.parentElement ?? headRow;
  const headings = drawn(head) ? [...headRow.cells].filter(drawn) : [];
  const names = [
    ...table.querySelectorAll<HTMLTableCellElement>("tbody th, tfoot th"),
  ].filter(drawn);
  if (headings.length === 0)
    return {
      still: "its headings are not drawn",
      names: names.length,
      problems: [],
    };

  // The top line: the top of the table's own box, or the bottom of the top bar.
  const own = box.classList.contains("ui-tscroll");
  const bar = document.querySelector(".shell-topbar");
  const line = () =>
    own
      ? box.getBoundingClientRect().top + box.clientTop
      : (bar?.getBoundingClientRect().bottom ?? 0);
  const headHeight = Math.max(
    ...headings.map((el) => el.getBoundingClientRect().height),
  );

  // From where the headings start to stick to where the table still has room under them.
  window.scrollTo({ top: 0, behavior: "instant" });
  box.scrollTo({ top: 0, left: 0, behavior: "instant" });
  await frames();
  const from = own ? 0 : headRow.getBoundingClientRect().top - line();
  const to = own
    ? box.scrollHeight - box.clientHeight
    : Math.min(
        document.documentElement.scrollHeight - window.innerHeight,
        table.getBoundingClientRect().bottom - line() - headHeight,
      );
  const range = to - from;
  const still =
    range > headHeight
      ? ""
      : `it scrolls only ${range > 0 ? px(range) : "0"} px under headings ${px(headHeight)} px tall`;
  const problems: string[] = [];
  if (range <= 1) return { still, names: names.length, problems };

  for (let step = 1; step <= steps; step += 1) {
    const top = from + (range * step) / steps;
    if (own) box.scrollTo({ top, behavior: "instant" });
    else window.scrollTo({ top, behavior: "instant" });
    await frames();
    const at = line();
    const left = box.getBoundingClientRect().left + box.clientLeft;
    const right = Math.min(left + box.clientWidth, window.innerWidth);
    const off: string[] = [];
    const covered: string[] = [];
    for (const heading of headings) {
      const rect = heading.getBoundingClientRect();
      const away = rect.top - at;
      if (Math.abs(away) > 2) {
        off.push(
          `the heading ${words(heading)} is ${px(away)} px ${away > 0 ? "under" : "over"} the top line`,
        );
        continue;
      }
      const start = Math.max(rect.left, left);
      const end = Math.min(rect.right, right);
      // Past the edge of a table wider than its box: nothing of it is drawn.
      if (end - start < 8) continue;
      const x = (start + end) / 2;
      const y = (rect.top + rect.bottom) / 2;
      // Not the corners: the card around a table has round ones.
      for (const [pointX, pointY] of [
        [x, y],
        [start + 3, y],
        [end - 3, y],
        [x, rect.top + 4],
        [x, rect.bottom - 4],
      ] as const) {
        const hit = document.elementFromPoint(pointX, pointY);
        if (hit !== null && heading.contains(hit)) continue;
        covered.push(
          `the heading ${words(heading)} is covered by ${hit === null ? "nothing that can be found" : words(hit.closest("th, td") ?? hit)}`,
        );
        break;
      }
    }
    const strayed = names.flatMap((name) => {
      const row = name.closest("tr");
      if (row === null) return [];
      const away =
        name.getBoundingClientRect().top - row.getBoundingClientRect().top;
      return Math.abs(away) > 2
        ? [
            `the row name ${words(name)} is ${px(away)} px ${away > 0 ? "under" : "over"} its own row`,
          ]
        : [];
    });
    // One line for each place: the first of each kind, and how many more there are.
    const parts = [off, covered, strayed].flatMap((list) =>
      list[0] === undefined
        ? []
        : [
            `${list[0]}${list.length > 1 ? ` (and ${String(list.length - 1)} more)` : ""}`,
          ],
    );
    if (parts.length > 0)
      problems.push(
        `step ${String(step)} of ${String(steps)}: ${parts.join("; ")}`,
      );
  }
  return { still, names: names.length, problems };
}

/** Waits until the page has drawn the rows of its table and is still. */
async function tableDrawn(page: Page): Promise<void> {
  await expect(
    page.locator("#shell-view .ui-tablewrap:visible tbody tr").first(),
  ).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(600);
}

/** Opens the page again with one recorded answer changed: the one whose address ends in `path`. */
async function reopenWith(
  page: Page,
  screen: Screen,
  path: string,
  change: (data: unknown) => unknown,
): Promise<void> {
  const recorded = [...loadFixture(screen.fixture)].find(([key]) =>
    key.endsWith(path),
  )?.[1].response.content.text;
  if (recorded === undefined)
    throw new Error(`no recorded answer for ${path} in ${screen.fixture}`);
  const { data } = JSON.parse(recorded) as { data: unknown };
  const body = JSON.stringify({ data: change(data) });
  await page.route(
    (url) => url.pathname.endsWith(path),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body,
      });
    },
  );
  await page.reload();
  await tableDrawn(page);
}

/** The recorded staff three times, each time with a number after the name: "Chan Dara 2". */
function threeTimesTheStaff(data: unknown): unknown {
  const answer = data as {
    people: { employee_id: string; name_en: string; name_km: string }[];
  };
  return {
    ...answer,
    people: [1, 2, 3].flatMap((time) =>
      answer.people.map((person) => ({
        ...person,
        employee_id: `${person.employee_id}-${String(time)}`,
        name_en: `${person.name_en} ${String(time)}`,
        name_km: `${person.name_km} ${String(time)}`,
      })),
    ),
  };
}

for (const item of HEADING_TABLES)
  for (const language of item.languages) {
    const title = `table headings, ${item.screen}${item.allMonths === true ? " for all months" : ""}, ${language} at ${String(item.width)}×${String(item.height)}`;
    test(title, async ({ page }) => {
      const screen = SCREENS.find((one) => one.name === item.screen);
      if (screen === undefined) throw new Error(`no screen ${item.screen}`);
      await page.setViewportSize({ width: item.width, height: item.height });
      await open(page, screen, { "chetana.language": language });
      await tableDrawn(page);
      if (item.moreStaff !== undefined)
        await reopenWith(page, screen, item.moreStaff, threeTimesTheStaff);
      if (item.allMonths === true) {
        await page
          .getByRole("group", { name: "Month", exact: true })
          .getByRole("button", { name: "All", exact: true })
          .click();
        await expect(
          page.locator('#shell-view tbody th[scope="row"]:visible').first(),
        ).toBeVisible();
        await page.waitForTimeout(600);
      }
      const found = await page.evaluate(tableHeadings, HEADING_STEPS);
      const problems = [...found.problems];
      if (found.still !== "")
        problems.unshift(`the check proves nothing here: ${found.still}`);
      if (item.names === true && found.names === 0)
        problems.unshift("the rows have no names (no row heading)");
      expect(problems, `${title}: ${problems.join("\n")}`).toEqual([]);
    });
  }

// 18, the other recorded screens, in English. A screen drawn twice (the open menu, a page in
// Khmer) is measured once. A screen with no such table, or one that does not scroll, passes.
for (const screen of SCREENS)
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    if (
      screen.open !== undefined ||
      screen.storage?.["chetana.language"] === "km" ||
      HEADING_TABLES.some(
        (item) =>
          item.screen === screen.name &&
          item.width === width &&
          item.height === height &&
          item.allMonths !== true,
      )
    )
      continue;
    const title = `table headings, other screens, ${screen.name} at ${String(width)}×${String(height)}`;
    test(title, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, screen, {
        ...screen.storage,
        "chetana.language": "en",
      });
      await expect(page.getByText(screen.ready).first()).toBeVisible({
        timeout: 30_000,
      });
      await page.waitForTimeout(600);
      const { problems } = await page.evaluate(tableHeadings, HEADING_STEPS);
      expect(problems, `${title}: ${problems.join("\n")}`).toEqual([]);
    });
  }

/** 18, Budget slid sideways to its last column. Runs in the page. Every row in turn comes to the
 *  middle of the screen. A section name is measured by its words, since its cell is as wide as
 *  the table. With `editable` the account names are buttons. */
async function slidBudget(editable: boolean): Promise<string[]> {
  const box = document.querySelector<HTMLElement>(
    'section[aria-labelledby="bu-for"] .ui-tablewrap',
  );
  const table = box?.querySelector("table") ?? null;
  const headRow = table?.tHead?.rows[0];
  const first = headRow?.cells[0];
  const last = headRow?.cells[headRow.cells.length - 1];
  if (
    box === null ||
    table === null ||
    headRow === undefined ||
    first === undefined ||
    last === undefined
  )
    return ["no Budget table on the page"];
  const px = (value: number) => String(Math.round(Math.abs(value)));
  const words = (el: Element): string => {
    const text = el.textContent.trim().replace(/\s+/g, " ");
    return text === ""
      ? `<${el.tagName.toLowerCase()}>`
      : `"${text.length > 32 ? `${text.slice(0, 32)}…` : text}"`;
  };
  const most = box.scrollWidth - box.clientWidth;
  if (most < 100)
    return [
      `the check proves nothing here: the table slides only ${px(most)} px sideways`,
    ];
  const own = box.classList.contains("ui-tscroll");
  const edge = () => box.getBoundingClientRect().left + box.clientLeft;

  const show = async (row: Element) => {
    const middle = (rect: DOMRect) => (rect.top + rect.bottom) / 2;
    if (own)
      box.scrollTo({
        top:
          box.scrollTop +
          middle(row.getBoundingClientRect()) -
          middle(box.getBoundingClientRect()),
        left: most,
        behavior: "instant",
      });
    else {
      box.scrollTo({ left: most, behavior: "instant" });
      window.scrollBy({
        top: middle(row.getBoundingClientRect()) - window.innerHeight / 2,
        behavior: "instant",
      });
    }
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          resolve();
        });
      });
    });
  };
  /** What is drawn over `cell` in the part of `rect` that shows, or null. */
  const coverOf = (cell: Element, rect: DOMRect): string | null => {
    const start = Math.max(rect.left, edge());
    const end = Math.min(rect.right, edge() + box.clientWidth);
    if (end - start < 8) return "the edge of the table";
    const y = (rect.top + rect.bottom) / 2;
    for (const x of [(start + end) / 2, start + 3, end - 3]) {
      const hit = document.elementFromPoint(x, y);
      if (hit === null) return "nothing that can be found";
      if (!cell.contains(hit)) return words(hit.closest("th, td") ?? hit);
    }
    return null;
  };
  const held = (cell: Element, what: string, wide: boolean): string | null => {
    let rect = cell.getBoundingClientRect();
    if (wide) {
      const range = document.createRange();
      range.selectNodeContents(cell);
      rect = range.getBoundingClientRect();
    }
    const away = rect.left - edge();
    // The words of a section name start after the space inside the cell.
    if (away < -2 || away > (wide ? 24 : 2))
      return `${what} ${words(cell)} is ${px(away)} px ${away < 0 ? "left" : "right"} of the table's left edge`;
    const cover = coverOf(cell, rect);
    return cover === null
      ? null
      : `${what} ${words(cell)} is covered by ${cover}`;
  };

  const problems: string[] = [];
  await show(headRow);
  const lastCover = coverOf(last, last.getBoundingClientRect());
  if (lastCover !== null)
    problems.push(`the heading ${words(last)} is covered by ${lastCover}`);
  let account = held(first, "the heading", false);

  const names: string[] = [];
  const low: string[] = [];
  let buttons = 0;
  for (const row of [...table.tBodies].flatMap((body) => [...body.rows])) {
    const cell = row.cells[0];
    if (cell === undefined) continue;
    await show(row);
    const section = cell.colSpan > 1;
    const problem = held(
      cell,
      section ? "the section name" : "the row name",
      section,
    );
    if (problem !== null) names.push(problem);
    for (const button of cell.querySelectorAll("button")) {
      buttons += 1;
      const { height } = button.getBoundingClientRect();
      if (height < 44 - 0.5)
        low.push(
          `the button ${words(button)} is ${px(height)} px high, not 44 or more`,
        );
    }
    // In a box of its own the heading also stays while the rows go up under it.
    if (own) account ??= held(first, "the heading", false);
  }
  if (account !== null) problems.push(account);
  for (const list of [names, low])
    problems.push(
      ...list.slice(0, 5),
      ...(list.length > 5 ? [`and ${String(list.length - 5)} more`] : []),
    );
  if (editable !== buttons > 0)
    problems.unshift(
      `${String(buttons)} account names are buttons, so this is not the budget the check asked for`,
    );
  return problems;
}

// 18, the pictures of Budget: at rest, and slid sideways (on a desktop also half way down).
for (const [width, height] of [
  [1440, 900],
  [768, 1024],
  [390, 844],
] as const)
  for (const [look, language, scheme] of [
    ["en light", "en", "light"],
    ["km light", "km", "light"],
    ["en dark", "en", "dark"],
    ["en can be edited", "en", "light"],
  ] as const) {
    const size = `${String(width)}×${String(height)}`;
    const title = `table headings, budget slid sideways, ${look} at ${size}`;
    test(title, async ({ page }) => {
      const editable = look === "en can be edited";
      const screen = SCREENS.find((item) => item.name === "ledger-budget");
      if (screen === undefined) throw new Error("no screen ledger-budget");
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height });
      await open(page, screen, { "chetana.language": language });
      await tableDrawn(page);
      // The recorded answer without its approved budget, whose amounts are last year's now:
      // a new budget that starts with them and is not sent yet.
      if (editable)
        await reopenWith(page, screen, "/ledger/budget-sheet", (data) => {
          const sheet = data as { budgets: { lines: unknown[] }[] };
          return {
            ...sheet,
            budgets: [],
            earlier_lines: sheet.budgets[0]?.lines ?? [],
          };
        });
      const shot = async (state: string) => {
        await page.screenshot({
          path: join(
            SHOTS,
            `budget-headings-${look.replaceAll(" ", "-")}-${String(width)}x${String(height)}-${state}.png`,
          ),
          fullPage: true,
        });
      };
      await shot("rest");
      const problems = await page.evaluate(slidBudget, editable);
      await page.evaluate(() => {
        const box = document.querySelector<HTMLElement>(
          'section[aria-labelledby="bu-for"] .ui-tablewrap',
        );
        box?.scrollTo({
          top: (box.scrollHeight - box.clientHeight) / 2,
          left: box.scrollWidth,
          behavior: "instant",
        });
        window.scrollTo({ top: 0, behavior: "instant" });
      });
      await page.waitForTimeout(100);
      await shot("slid");
      expect(problems, `${title}: ${problems.join("\n")}`).toEqual([]);
    });
  }

// 19. Whole amounts (SF8, UX-49). In the value lists of Bank and cash and Month end, and in the rows
//     of Books check on a phone, each amount ($ or ៛) is on one line, with its minus and its
//     currency sign; it ends at the right edge of its list, does not touch its label and stays in
//     its card. 1 px is allowed. A record number in a list is on one line too. Each place has a
//     fixed number of amounts, so a missing amount cannot pass. The lists are found by their card,
//     not by a class name. Bank and cash is also measured with a ticked deposit, with a riel
//     statement that does not match, and with a matched riel account; Month end also with a loss
//     and its entry number. The last two come from a changed made-up answer.
interface AmountPlace {
  /** Finds the value lists, or the rows, by their card. */
  list: string;
  /** Finds the values in one list; the label of a value is the element before it. */
  value: string;
  word: "list" | "row";
  lists: number;
  /** How many amounts, and how many record numbers, all these lists have together. */
  amounts: number;
  numbers: number;
}

/** Runs in the page. */
function wholeAmounts(places: readonly AmountPlace[]): string[] {
  const problems: string[] = [];
  const px = (value: number) => String(Math.round(Math.abs(value)));
  const words = (el: Element | null | undefined): string =>
    `"${el?.textContent.trim().replace(/\s+/g, " ") ?? "?"}"`;
  /** The box around the drawn text of `el`, and on how many lines the text is. */
  const drawn = (el: Element) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const boxes = [...range.getClientRects()].filter((box) => box.width > 0);
    const lines: number[] = [];
    for (const box of boxes) {
      const middle = (box.top + box.bottom) / 2;
      if (!lines.some((line) => Math.abs(line - middle) < box.height / 2))
        lines.push(middle);
    }
    return {
      lines: lines.length,
      left: Math.min(...boxes.map((box) => box.left)),
      right: Math.max(...boxes.map((box) => box.right)),
      top: Math.min(...boxes.map((box) => box.top)),
      bottom: Math.max(...boxes.map((box) => box.bottom)),
    };
  };
  /** The heading over the list, else the heading of its card. */
  const nameOf = (list: Element): string => {
    let before = list.previousElementSibling;
    while (before !== null && !/^H[2-4]$/.test(before.tagName))
      before = before.previousElementSibling;
    return words(before ?? list.closest("section")?.querySelector("h2, h3"));
  };

  for (const place of places) {
    const lists = [...document.querySelectorAll(place.list)].filter(
      (list) => list.getBoundingClientRect().height > 0,
    );
    let amounts = 0;
    let numbers = 0;
    for (const list of lists) {
      const name = nameOf(list);
      const style = getComputedStyle(list);
      const edge =
        list.getBoundingClientRect().right -
        parseFloat(style.borderRightWidth) -
        parseFloat(style.paddingRight);
      const card = list.closest("section")?.getBoundingClientRect();
      for (const value of list.querySelectorAll(place.value)) {
        for (const link of value.querySelectorAll("a")) {
          numbers += 1;
          const { lines } = drawn(link);
          if (lines !== 1)
            problems.push(
              `${name}: the record number ${words(link)} is broken over ${String(lines)} lines, not 1 (UX-49)`,
            );
        }
        if (!/[$៛]/.test(value.textContent)) continue;
        amounts += 1;
        const what = `${name}: ${words(value)}`;
        const text = drawn(value);
        if (text.lines === 0) {
          problems.push(`${what} is not drawn`);
          continue;
        }
        if (text.lines > 1)
          problems.push(
            `${what} is broken over ${String(text.lines)} lines, not 1 (UX-49)`,
          );
        const away = edge - text.right;
        if (Math.abs(away) > 1)
          problems.push(
            `${what} ends ${px(away)} px ${away > 0 ? "before" : "after"} the right edge of its ${place.word} (UX-49)`,
          );
        const label = value.previousElementSibling;
        if (label === null) problems.push(`${what} has no label before it`);
        else {
          const beside = drawn(label);
          if (
            beside.top < text.bottom &&
            text.top < beside.bottom &&
            text.left - beside.right < 1
          )
            problems.push(`${what} touches its label ${words(label)} (UX-49)`);
        }
        if (
          card !== undefined &&
          (text.left < card.left - 1 || text.right > card.right + 1)
        )
          problems.push(`${what} leaves its card (UX-49)`);
      }
    }
    for (const [found, wanted, kind] of [
      [lists.length, place.lists, `${place.word}s`],
      [amounts, place.amounts, "amounts"],
      [numbers, place.numbers, "record numbers"],
    ] as const)
      if (found !== wanted)
        problems.unshift(
          `the check proves nothing here: ${String(found)} ${kind} at ${place.list}, not ${String(wanted)}`,
        );
  }
  return problems;
}

/** The value list of one card, or of one part of a page. */
function valueList(
  card: string,
  amounts: number,
  numbers = 0,
  lists = 1,
): AmountPlace {
  return {
    list: `${card} dl`,
    value: ":scope > dd",
    word: "list",
    lists,
    amounts,
    numbers,
  };
}

const BANK_PART = "#bc-tab-panel-bank";
const RIEL_AT_MONTH_END = 'section[aria-labelledby="cl-riel"]';

interface AmountState {
  name: string;
  /** Brings the page into this state, from the state before it. */
  show?: (page: Page, screen: Screen) => Promise<void>;
  places: readonly AmountPlace[];
}

const AMOUNT_SCREENS: readonly {
  screen: string;
  /** Books check: only the phone puts an amount under its title. */
  phoneOnly?: true;
  states: readonly AmountState[];
}[] = [
  {
    screen: "ledger-bank-cash",
    states: [
      {
        name: "as recorded",
        places: [
          valueList('section[aria-labelledby="pc-title"]', 3),
          valueList('section[aria-labelledby="kh-title"]', 2, 1),
          valueList('section[aria-labelledby="khb-title"]', 2, 1),
          valueList(BANK_PART, 5),
        ],
      },
      {
        name: "a ticked deposit",
        show: async (page) => {
          await page.getByRole("checkbox", { name: /JE270868/ }).check();
          await expect(page.locator(`${BANK_PART} dl`)).toContainText(
            "-$450.00",
          );
        },
        places: [valueList(BANK_PART, 5)],
      },
      {
        name: "a riel difference",
        show: async (page) => {
          await page.locator("#bc-bank").selectOption("1021");
          await page.locator("#bk-s-1021").fill("9120000");
          await expect(page.locator(`${BANK_PART} dl`)).toContainText(
            "-1,000,000 ៛",
          );
        },
        places: [valueList(BANK_PART, 5)],
      },
      {
        name: "a matched riel account",
        show: async (page, screen) => {
          await reopenWith(page, screen, "/ledger/bank-cash", (data) => {
            const answer = data as { banks: { code: string }[] };
            return {
              ...answer,
              banks: answer.banks.map((bank) =>
                bank.code === "1021"
                  ? {
                      ...bank,
                      match: {
                        statement_balance_cents: 200_494,
                        statement_riel: 8_120_000,
                        status: "MATCHED",
                        by_name: "Owner",
                        at: "2027-09-24T02:00:00Z",
                        lines: 0,
                      },
                    }
                  : bank,
              ),
            };
          });
          await page.locator("#bc-bank").selectOption("1021");
          // A matched account has no box for the statement balance.
          await expect(page.locator("#bk-s-1021")).toHaveCount(0);
          await expect(page.locator(`${BANK_PART} dl`)).toContainText(
            "8,120,000 ៛",
          );
        },
        places: [valueList(BANK_PART, 3)],
      },
    ],
  },
  {
    screen: "ledger-month-end",
    states: [
      {
        name: "as recorded",
        places: [valueList(RIEL_AT_MONTH_END, 8, 0, 2)],
      },
      {
        name: "a loss",
        show: async (page, screen) => {
          await reopenWith(page, screen, "/ledger/month-end", (data) => {
            const answer = data as {
              riel_accounts: { before_cents: number }[];
            };
            return {
              ...answer,
              riel_accounts: answer.riel_accounts.map((account) => ({
                ...account,
                after_cents: account.before_cents - 2_445,
                gain_cents: -2_445,
                entry_number: "JE270930",
              })),
            };
          });
          await expect(
            page.locator(`${RIEL_AT_MONTH_END} dl`).first(),
          ).toContainText("-$24.45");
        },
        places: [valueList(RIEL_AT_MONTH_END, 8, 2, 2)],
      },
    ],
  },
  {
    screen: "ledger-books-check",
    phoneOnly: true,
    states: [
      {
        name: "as recorded",
        places: [
          {
            // The first part of a line: its title, then its amount. One of the four has no amount.
            list: 'section[aria-labelledby^="bkc-g-"] li > div:first-child',
            value: ":scope > span",
            word: "row",
            lists: 4,
            amounts: 3,
            numbers: 0,
          },
        ],
      },
    ],
  },
];

for (const item of AMOUNT_SCREENS)
  for (const [look, language, scheme] of [
    ["en light", "en", "light"],
    ["km light", "km", "light"],
    ["en dark", "en", "dark"],
  ] as const)
    for (const [width, height] of [
      [390, 844],
      [1024, 768],
      [1440, 900],
    ] as const) {
      if (item.phoneOnly === true && width !== 390) continue;
      // The dark look has the same rules, so it is measured at the two ends only.
      if (scheme === "dark" && width === 1024) continue;
      const title = `whole amounts, ${item.screen}, ${look} at ${String(width)}×${String(height)}`;
      test(title, async ({ page }) => {
        const screen = SCREENS.find((one) => one.name === item.screen);
        if (screen === undefined) throw new Error(`no screen ${item.screen}`);
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height });
        await open(page, screen, { "chetana.language": language });
        const problems: string[] = [];
        for (const state of item.states) {
          if (state.show !== undefined) await state.show(page, screen);
          for (const { list } of state.places)
            await expect(
              page.locator(list).first(),
              `${title}, ${state.name}: nothing at ${list}`,
            ).toBeVisible({ timeout: 30_000 });
          await page.waitForLoadState("networkidle");
          await page.waitForTimeout(600);
          await page.screenshot({
            path: join(
              SHOTS,
              `whole-amounts-${item.screen}-${look.replaceAll(" ", "-")}-${String(width)}x${String(height)}-${state.name.replaceAll(" ", "-")}.png`,
            ),
            fullPage: true,
          });
          const found = await page.evaluate(wholeAmounts, state.places);
          problems.push(...found.map((problem) => `${state.name}: ${problem}`));
        }
        expect(problems, `${title}:\n${problems.join("\n")}`).toEqual([]);
      });
    }

// 20. Budget says that the amounts are not sent yet (T30, UX-45). On a budget that can be edited,
//     the made-up answer of check 18, one amount of one account is changed and the last button of
//     the dialog is pressed. The page then shows a warning with the owner's sentence, it does not
//     say that the amounts are saved, and it is not wider than the window. One picture of the
//     dialog, with its last button in view, and one of the page with the warning.
const BUDGET_NOT_SENT = {
  en: "These amounts are only on this screen. They are not saved until you send the budget. If you reload, close the app or sign out first, they are lost.",
  km: "ចំនួនទាំងនេះនៅតែលើអេក្រង់នេះប៉ុណ្ណោះ។ វាមិនទាន់បានរក្សាទុកទេ រហូតដល់អ្នកផ្ញើថវិកា។ ប្រសិនបើអ្នកផ្ទុកទំព័រឡើងវិញ បិទកម្មវិធី ឬចាកចេញពីគណនីមុននោះ ចំនួនទាំងនេះនឹងបាត់។",
} as const;
const BUDGET_OLD_SAVED = {
  en: "Budget amounts saved.",
  km: "បានរក្សាទុកចំនួនថវិកា។",
} as const;

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const)
  for (const [look, language, scheme] of [
    ["en light", "en", "light"],
    ["km light", "km", "light"],
    ["en dark", "en", "dark"],
  ] as const) {
    const title = `budget amounts not sent, ${look} at ${String(width)}×${String(height)}`;
    test(title, async ({ page }) => {
      const screen = SCREENS.find((item) => item.name === "ledger-budget");
      if (screen === undefined) throw new Error("no screen ledger-budget");
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height });
      await open(page, screen, { "chetana.language": language });
      await tableDrawn(page);
      await reopenWith(page, screen, "/ledger/budget-sheet", (data) => {
        const sheet = data as { budgets: { lines: unknown[] }[] };
        return {
          ...sheet,
          budgets: [],
          earlier_lines: sheet.budgets[0]?.lines ?? [],
        };
      });
      const shot = async (state: string, fullPage: boolean) => {
        await page.screenshot({
          path: join(
            SHOTS,
            `budget-not-sent-${look.replaceAll(" ", "-")}-${String(width)}x${String(height)}-${state}.png`,
          ),
          fullPage,
        });
      };

      const budget = page.locator('.shell-page[data-page="budget"]');
      await budget.locator("tbody th button").first().click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await dialog.locator("#bu-1").fill("1234.56");
      const last = dialog.getByRole("button").last();
      await last.scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await shot("dialog", false);
      await last.click();
      await expect(dialog).toHaveCount(0);
      await expect(
        budget.locator("tbody"),
        `${title}: the changed amount is not on the page`,
      ).toContainText("$1,234.56");
      await page.waitForTimeout(600);
      await page.evaluate(() => {
        window.scrollTo({ top: 0, behavior: "instant" });
      });
      await shot("page", true);

      const said = async (selector: string) =>
        (await budget.locator(selector).allInnerTexts()).map((text) =>
          text.trim().replace(/\s+/g, " "),
        );
      const problems: string[] = [];
      if (
        !(await said(".ui-notice.warn:visible")).includes(
          BUDGET_NOT_SENT[language],
        )
      ) {
        const notices = await said(".ui-notice:visible");
        problems.push(
          `no warning that the amounts are not sent; the page says ${notices.length === 0 ? "nothing" : notices.map((text) => `"${text}"`).join(" and ")} (UX-45)`,
        );
      }
      if (
        (await budget
          .getByText(BUDGET_OLD_SAVED[language])
          .filter({ visible: true })
          .count()) > 0
      )
        problems.push(
          `the page says "${BUDGET_OLD_SAVED[language]}" for amounts that are not sent (UX-45)`,
        );
      const wide = await page.evaluate(() =>
        Math.max(
          document.documentElement.scrollWidth,
          document.body.scrollWidth,
        ),
      );
      if (wide > width + 1)
        problems.push(
          `the page is ${String(wide)} px wide in a ${String(width)} px window`,
        );
      expect(problems, `${title}:\n${problems.join("\n")}`).toEqual([]);
    });
  }
